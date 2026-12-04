/**
 * Khối lượng, bảng giá, lượt tính phí, bảng kê tháng (YCBS-01 §6, SPEC-ycbs01 §7; YCBS-03 gói B, SPEC-ycbs03-goi-B).
 *  - Lượt phí ghi trong transaction của b18 (giao / giao không được / trả về kho) — recordCharge(client, …).
 *  - Bảng kê đọc qua materialized view kv_mv_charge_month (lib/schema.js), không tính trên bảng nghiệp vụ.
 *  - Kỳ tính theo giờ Việt Nam bằng phép cộng 7 giờ, KHÔNG phụ thuộc múi giờ của tiến trình (SPEC-ycbs03-goi-B §2.1).
 *  - Trạng thái bảng kê: provisional (Tạm tính, tháng đang chạy) → draft (Nháp, kỳ đã qua) → closed → confirmed | disputed |
 *    auto_accepted. Tạm tính không chốt, không xác nhận, không khiếu nại được.
 * Còn mở (SPEC-ycbs01 §18): bảng "lượt tính phí" của YCBS-01 lệch cột — tạm tính cả hai quan hệ cho mọi lượt có phí.
 */
const crypto = require('crypto');
const calendar = require('./calendar');
const {vndWords} = require('./vnd-words');
const {KvError, CODES} = require('./errors');
const packs = require('./packs');

const RELATIONS = {BTCOM: 'btcom_xeca', PARTNER: 'xeca_partner'};
const DEFAULT_PRICE = {[RELATIONS.BTCOM]: 1508, [RELATIONS.PARTNER]: 1400}; // D15, đồng/kg gồm VAT
const AUTO_ACCEPT_DAYS = 5; // YCBS-01 §6.4: quá 05 ngày làm việc không phản hồi = chấp thuận
/**
 * Loại lượt nào sinh phí — quyết định Ban sản phẩm 01/12/2026 (SPEC-ycbs03-goi-B §2.7). Bật / tắt từng loại tại đây:
 *  - stock_in: lượt chính, b12 chặng 1 (nhập kho trung chuyển);
 *  - delivered: b18 giao thành công — KHÔNG tính (tránh tính hai lần với b12);
 *  - redelivery: b18 giao lại từ lần 2; returned: b18 trả về kho — lượt phụ, đang giữ.
 */
const CHARGEABLE = Object.freeze({stock_in: true, delivered: false, redelivery: true, returned: true});
// Loại lượt hiện trên bảng kê (lọc được). delivered: lượt cũ trước 01/12/2026 còn trong kỳ đã chốt.
const KINDS = ['stock_in', 'delivered', 'redelivery', 'returned', 'adjustment'];
const ST = {PROVISIONAL: 'provisional', DRAFT: 'draft', CLOSED: 'closed'};
// Khoá tư vấn (pg_advisory_*): làm mới bảng tổng hợp; lập / cập nhật bảng kê.
const LOCK = {REFRESH: 7310001, STATEMENT: 7310002};
const VN_OFFSET_MS = 7 * 3600 * 1000;

const round1 = n => Math.round(Number(n || 0) * 10) / 10;
const money = n => Math.round(Number(n || 0));

/** Ngày 'YYYY-MM-DD' theo giờ Việt Nam (UTC+7, không có giờ mùa hè). */
function vnDate(d){
    return new Date(new Date(d).getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** Kỳ 'YYYY-MM' theo giờ Việt Nam. */
function vnPeriod(d){
    return vnDate(d).slice(0, 7);
}
const period = vnPeriod;

function prevPeriod(p){
    const [y, m] = String(p).split('-').map(Number);
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** 'YYYY-MM' -> 'MM/YYYY' */
function periodText(p){
    const [y, m] = String(p).split('-');
    return `${m}/${y}`;
}

/** Đơn giá hiệu lực tại [at]: ưu tiên dòng riêng của bên (party), rồi dòng chung. */
async function priceAt(client, relation, party, at){
    const rs = await client.query(
        `SELECT price_per_kg FROM kv_tariff WHERE relation = $1 AND (party = $2 OR party IS NULL)
           AND valid_from <= $3::date AND (valid_to IS NULL OR valid_to >= $3::date)
         ORDER BY (party IS NULL), valid_from DESC LIMIT 1`, [relation, party == null ? null : String(party), vnDate(at)]);
    return rs.rowCount ? Number(rs.rows[0].price_per_kg) : null;
}

/** Khối lượng một lượt = Σ(số thực tế × kg/đơn vị), làm tròn 0,1 kg (YCBS-01 §6.1). */
function weightOf(lines, cpLines){
    const byId = new Map(lines.map(l => [l.id, l]));
    let kg = 0;
    for (const c of cpLines){
        const l = byId.get(c.request_line);
        if (!l) continue;
        const per = l.unit_weight != null ? Number(l.unit_weight) : (Number(l.qty) > 0 ? Number(l.weight) / Number(l.qty) : 0);
        kg += Number(c.qty) * per;
    }
    return round1(kg);
}

/**
 * Dòng lượt phí (chưa ghi): khối lượng, đơn giá hiệu lực tại [at] của hai quan hệ, kỳ theo giờ Việt Nam.
 * Dùng chung cho ghi trực tiếp (recordCharge) và lệnh chuyển đổi dữ liệu (lib/charge-convert.js).
 */
async function buildCharge(client, {kind, req, hub, weight, attemptNo, at, by, note = null}){
    const partner = (hub && hub.partner) || null;
    const bp = (await priceAt(client, RELATIONS.BTCOM, req.owner, at)) ?? DEFAULT_PRICE[RELATIONS.BTCOM];
    const pp = (await priceAt(client, RELATIONS.PARTNER, partner, at)) ?? DEFAULT_PRICE[RELATIONS.PARTNER];
    return {
        id: crypto.randomUUID(), request: req.id, kind, attempt_no: attemptNo, occurred_at: new Date(at).toISOString(),
        owner: req.owner, partner, weight_kg: weight, btcom_price: bp, btcom_amount: money(weight * bp),
        partner_price: pp, partner_amount: money(weight * pp), period: period(at), note, created_by: by,
    };
}

/**
 * Thêm một lượt phí. Lượt nhập kho (stock_in): chỉ thêm khi yêu cầu chưa có lượt nhập kho (chỉ mục duy nhất
 * kv_charge_stock_in_unique là lớp chặn cuối). @returns {boolean} đã thêm
 */
async function insertCharge(client, row){
    const guard = row.kind === 'stock_in'
        ? "WHERE NOT EXISTS (SELECT 1 FROM kv_charge WHERE request = $2 AND kind = 'stock_in')"
        : '';
    const rs = await client.query(
        `INSERT INTO kv_charge (id, request, kind, attempt_no, occurred_at, owner, partner, weight_kg, btcom_price, btcom_amount,
            partner_price, partner_amount, period, note, created_by, created_at, updated_at)
         SELECT $1::uuid, $2::uuid, $3::varchar, $4::smallint, $5::timestamptz, $6::integer, $7::varchar, $8::numeric, $9::numeric,
                $10::numeric, $11::numeric, $12::numeric, $13::varchar, $14::varchar, $15::varchar, NOW(), NOW() ${guard}`,
        [row.id, row.request, row.kind, row.attempt_no, row.occurred_at, row.owner, row.partner, row.weight_kg, row.btcom_price,
            row.btcom_amount, row.partner_price, row.partner_amount, row.period, row.note, row.created_by]);
    return rs.rowCount > 0;
}

/**
 * Ghi lượt phí trong transaction của bước (SPEC-ycbs03-goi-B §2.7).
 * @param {string} kind stock_in (b12) | delivered | failed_attempt | returned (b18)
 * @param {{req, lines, cpLines, hub, at: Date, by}} ctx — cpLines: số thực tế của lượt (nhập kho / giao / mang đi)
 * @returns {object|null} lượt đã ghi (null nếu lượt không tính phí: tắt trong CHARGEABLE, D12, khối lượng 0, đã có lượt nhập kho)
 */
async function recordCharge(client, kind, ctx){
    const {req, lines, hub, at, by} = ctx;
    // Khối lượng mang đi = toàn bộ số đã xuất kho b17 (dòng KV2 đã đúng số lệnh).
    const carried = () => round1(lines.reduce((s, l) => s + Number(l.weight || 0), 0));
    let weight;
    let chargeKind = kind;
    let attemptNo = Number(req.delivery_attempts || 0) + 1;
    if (kind === 'stock_in'){
        // Nhập kho bao nhiêu tính bấy nhiêu: dòng hỏng / hết hạn đã là số 0 ở stockInGuard, dòng thiếu là số thực nhập.
        weight = weightOf(lines, ctx.cpLines || []);
        attemptNo = 1;
    } else if (kind === 'delivered'){
        weight = weightOf(lines, ctx.cpLines || []);
    } else if (kind === 'failed_attempt'){
        // Lượt giao không được thứ attempts+1: lần đầu (giao lại lần 1) không tính phí; từ lần 2 tính như một lượt đi mới (D12).
        if (attemptNo < 2) return null;
        chargeKind = 'redelivery';
        weight = carried();
    } else if (kind === 'returned'){
        weight = carried();
    } else {
        throw new Error(`Loại lượt phí lạ: ${kind}`);
    }
    if (!CHARGEABLE[chargeKind]) return null;
    if (!(weight > 0)) return null;
    const row = await buildCharge(client, {kind: chargeKind, req, hub, weight, attemptNo, at, by});
    return (await insertCharge(client, row)) ? row : null;
}

async function inTransaction(pool, fn){
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const out = await fn(client);
        await client.query('COMMIT');
        return out;
    } catch (e){
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
}

/**
 * Làm mới bảng tổng hợp KHÔNG chặn người đang đọc (SPEC-ycbs03-goi-B §2.3.1): REFRESH ... CONCURRENTLY chỉ giữ khoá EXCLUSIVE,
 * không xung đột với SELECT. Khoá tư vấn để không chạy chồng: mặc định bỏ qua khi đang có lần khác; wait = chờ (khi chốt).
 * Thiếu chỉ mục duy nhất (chưa đồng bộ bảng) thì báo lỗi — KHÔNG quay về lệnh làm mới thường (chặn người đọc).
 * @returns {Promise<boolean>} false nếu bỏ qua vì đang có lần làm mới khác
 */
async function refreshMv(pool, {wait = false} = {}){
    return inTransaction(pool, async client => {
        await client.query(`SET LOCAL lock_timeout = '${wait ? '30s' : '5s'}'`);
        await client.query("SET LOCAL statement_timeout = '60s'");
        if (wait){
            await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK.REFRESH]);
        } else {
            const r = await client.query('SELECT pg_try_advisory_xact_lock($1) AS ok', [LOCK.REFRESH]);
            if (!r.rows[0].ok) return false;
        }
        await client.query('REFRESH MATERIALIZED VIEW CONCURRENTLY kv_mv_charge_month');
        return true;
    });
}

/** Nhóm (quan hệ, bên, kỳ) có lượt phí, theo điều kiện kỳ [cond] ('=' | '<') so với [p]. */
async function chargeGroups(pool, cond, p){
    return (await pool.query(
        `SELECT relation, party, period, SUM(amount) AS total, SUM(weight_kg) AS kg FROM kv_mv_charge_month
         WHERE period ${cond === '<' ? '<' : '='} $1 GROUP BY relation, party, period ORDER BY period, relation, party`, [p])).rows;
}

/**
 * Lập hoặc cập nhật bảng kê cho các nhóm, KHÔNG lập trùng (SPEC-ycbs03-goi-B §2.1): một khoá tư vấn chung, tìm dòng có sẵn
 * bằng COALESCE(party, '') (dòng cũ party NULL coi là bên rỗng), có thì cập nhật, chưa có mới thêm với party là chuỗi.
 * [to] = provisional: chỉ thêm / cập nhật dòng tạm tính. [to] = draft: thêm, chuyển tạm tính -> nháp, cập nhật nháp.
 * Bảng kê đã chốt (và sau đó) không đụng tới.
 * @returns {{created: number, updated: number}}
 */
async function upsertStatements(pool, groups, to, scope){
    return inTransaction(pool, async client => {
        await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK.STATEMENT]);
        let created = 0;
        let updated = 0;
        for (const g of groups){
            const party = g.party == null ? '' : String(g.party);
            const cur = (await client.query(
                `SELECT id, status FROM kv_statement WHERE relation = $1 AND COALESCE(party, '') = $2 AND period = $3
                 ORDER BY created_at, id LIMIT 1 FOR UPDATE`, [g.relation, party, g.period])).rows[0];
            if (!cur){
                await client.query(
                    `INSERT INTO kv_statement (id, relation, party, period, status, total, total_kg, created_at, updated_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())`,
                    [crypto.randomUUID(), g.relation, party, g.period, to, money(g.total), round1(g.kg)]);
                created++;
                continue;
            }
            const editable = to === ST.DRAFT ? [ST.PROVISIONAL, ST.DRAFT] : [ST.PROVISIONAL];
            if (!editable.includes(cur.status)) continue;
            await client.query('UPDATE kv_statement SET status = $2, total = $3, total_kg = $4, updated_at = NOW() WHERE id = $1',
                [cur.id, to, money(g.total), round1(g.kg)]);
            updated++;
        }
        // Bảng kê Nháp / Tạm tính trong phạm vi mà không còn lượt nào (vd lượt bị vô hiệu, SPEC-ycbs03-goi-B §2.7): tổng về 0.
        let emptied = 0;
        if (scope){
            const editable = to === ST.DRAFT ? [ST.PROVISIONAL, ST.DRAFT] : [ST.PROVISIONAL];
            const rs = await client.query(
                `UPDATE kv_statement st SET total = 0, total_kg = 0, updated_at = NOW()
                 WHERE st.status = ANY($1) AND st.period ${scope.cond === '<' ? '<' : '='} $2 AND (st.total <> 0 OR st.total_kg <> 0)
                   AND NOT EXISTS (SELECT 1 FROM kv_mv_charge_month m WHERE m.period = st.period AND m.relation = st.relation
                                     AND m.party = COALESCE(st.party, ''))`, [editable, scope.p]);
            emptied = rs.rowCount || 0;
        }
        return emptied ? {created, updated, emptied} : {created, updated};
    });
}

/**
 * Lập bảng kê Nháp cho MỌI kỳ trước kỳ hiện tại (giờ Việt Nam) còn thiếu — chỉ kỳ có lượt phí, không đụng kỳ đã chốt.
 * Không phụ thuộc hôm nay là ngày mấy: lỡ ngày 01 thì lần chạy sau tự bù (YCBS-03 §3.3 mục 2).
 */
async function draftPending(pool, now = new Date()){
    await refreshMv(pool, {wait: true});
    const p = vnPeriod(now);
    return upsertStatements(pool, await chargeGroups(pool, '<', p), ST.DRAFT, {cond: '<', p});
}

/** Bảng kê Tạm tính của tháng hiện tại cho mọi bên có lượt phí (YCBS-03 §3.3 mục 1). */
async function upsertProvisional(pool, now = new Date()){
    const p = vnPeriod(now);
    return upsertStatements(pool, await chargeGroups(pool, '=', p), ST.PROVISIONAL, {cond: '=', p});
}

/** Việc nền mỗi 2 phút: làm mới bảng tổng hợp (không chặn người đọc) rồi cập nhật kỳ tạm tính. */
async function refreshJob(db, now = new Date()){
    const refreshed = await refreshMv(db.pool);
    const provisional = await upsertProvisional(db.pool, now);
    return {refreshed, provisional};
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Kiểm bộ lọc dòng bảng kê: {from, to: 'YYYY-MM-DD', kind, q}. */
function normalizeFilters(f){
    f = f || {};
    const out = {};
    for (const k of ['from', 'to']){
        if (f[k] == null || f[k] === '') continue;
        if (!DATE_RE.test(String(f[k]))) throw new KvError(CODES.VALIDATION, `Ngày lọc không hợp lệ: ${f[k]} (YYYY-MM-DD)`);
        out[k] = String(f[k]);
    }
    if (f.kind != null && f.kind !== ''){
        if (!KINDS.includes(f.kind)) throw new KvError(CODES.VALIDATION, `Loại lượt không hợp lệ: ${f.kind}`);
        out.kind = f.kind;
    }
    const q = String(f.q == null ? '' : f.q).trim();
    if (q){
        if (q.length > 50) throw new KvError(CODES.VALIDATION, 'Từ khoá tìm tối đa 50 ký tự');
        out.q = q;
    }
    return out;
}

/** Dòng tổng: số lượt (không tính dòng điều chỉnh), tổng khối lượng, tổng tiền, bằng chữ. */
function totalsOf(lines){
    const total = money(lines.reduce((s, l) => s + Number(l.amount || 0), 0));
    return {
        count: lines.filter(l => l.kind !== 'adjustment').length,
        total_kg: round1(lines.reduce((s, l) => s + Number(l.weight_kg || 0), 0)),
        total,
        total_words: vndWords(total),
    };
}

/** Thời điểm của mốc (như clock.at của transition): giờ máy khách nếu có và không lệch quá ngưỡng, ngược lại giờ máy chủ. */
const CP_AT = 'CASE WHEN cp.clock_flag OR cp.client_time IS NULL THEN cp.server_time ELSE cp.client_time END';

/**
 * Dòng bảng kê (đã lọc) + phần thông tin + phản hồi. Chỉ mang đơn giá / tiền của ĐÚNG quan hệ của bảng kê (YCBS-03 §3.3 mục 8).
 * Phần thông tin (SPEC-ycbs03-goi-B §2.7): dòng thiếu / hỏng / hết hạn ở b12 trong kỳ (theo thời điểm nhập kho, giờ Việt Nam)
 * kèm số biên bản chênh lệch b12; lọc theo bên của bảng kê: đối tác -> kho thuộc đối tác; BTCOM -> chủ hàng.
 */
async function statementLines(pool, st, filters){
    const f = normalizeFilters(filters);
    const party = st.party == null ? '' : String(st.party);
    const params = [st.period, st.relation, party];
    const where = ['period = $1', 'relation = $2', 'party = $3'];
    if (f.from){ params.push(f.from); where.push(`occurred_date >= $${params.length}`); }
    if (f.to){ params.push(f.to); where.push(`occurred_date <= $${params.length}`); }
    if (f.kind){ params.push(f.kind); where.push(`kind = $${params.length}`); }
    if (f.q){ params.push(`%${f.q}%`); where.push(`(code ILIKE $${params.length} OR source_inv_code ILIKE $${params.length})`); }
    const lines = (await pool.query(
        `SELECT charge, request, code, leg, source_inv_code, drop_name, tokhai_no, hub_name, kind, attempt_no, occurred_at,
                occurred_date, weight_kg, price, amount, note, packs
         FROM kv_mv_charge_month WHERE ${where.join(' AND ')} ORDER BY occurred_at, charge`, params)).rows;
    // YCBS-03 Gói C: cột số kiện chỉ hiện khi bật xeca-khovan.packs.enabled (không ảnh hưởng tiền). Tắt thì bỏ hẳn cột
    // (lib/statement-export.js columnsFor) — lỗi kiểm thử lab 03/12/2026: cột "Số kiện" trống vẫn hiện trên màn hình và tệp Excel.
    const packsOn = !!(await packs.isOn(pool));
    if (!packsOn) lines.forEach(l => { l.packs = null; });
    const byParty = st.relation === RELATIONS.PARTNER
        ? "COALESCE((SELECT h.partner FROM kv_hub h WHERE h.id = r.hub), '') = $2"
        : "COALESCE(r.owner::text, '') = $2";
    const info = (await pool.query(
        `SELECT r.code, l.product_code, l.product_name, l.unit, cl.qty AS stocked_qty, l.stock_in_status, cl.reason,
                (SELECT d.no FROM kv_document d WHERE d.request = r.id AND d.kind = 'bbcl' AND d.step = 12 AND d.status <> 'cancelled'
                  ORDER BY d.created_at DESC LIMIT 1) AS bbcl_no,
                to_char((${CP_AT}) AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS stock_in_date
         FROM kv_checkpoint cp JOIN kv_request r ON r.id = cp.request JOIN kv_checkpoint_line cl ON cl.checkpoint = cp.id
              JOIN kv_request_line l ON l.id = cl.request_line
         WHERE cp.step = 12 AND cp.action = 'stock_in' AND l.stock_in_status IN ('short', 'damaged', 'expired')
           AND to_char((${CP_AT}) AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') = $1 AND ${byParty}
         ORDER BY r.code, l.sort_order, l.product_code`, [st.period, party])).rows;
    const feedback = (await pool.query('SELECT * FROM kv_statement_feedback WHERE statement = $1 ORDER BY created_at', [st.id])).rows;
    const totals = totalsOf(lines);
    return Object.assign({statement: st, filters: f, lines, info, feedback, packs_enabled: packsOn}, totals);
}

/** Đối soát chốt bảng kê Nháp của kỳ đã qua (draft -> closed), tổng tính lại từ số mới nhất. */
async function closeStatement(db, st, user, now = new Date()){
    if (st.status === ST.PROVISIONAL || st.period >= vnPeriod(now)){
        throw new KvError(CODES.INVALID_TRANSITION, 'Kỳ tạm tính chưa chốt được — bảng kê chính thức lập ngày 01 tháng sau');
    }
    if (st.status !== ST.DRAFT) throw new KvError(CODES.INVALID_TRANSITION, 'Bảng kê đã chốt');
    await refreshMv(db.pool, {wait: true});
    const g = (await db.pool.query(
        `SELECT COALESCE(SUM(amount), 0) AS total, COALESCE(SUM(weight_kg), 0) AS kg FROM kv_mv_charge_month
         WHERE period = $1 AND relation = $2 AND party = $3`, [st.period, st.relation, st.party == null ? '' : String(st.party)])).rows[0];
    const rs = await db.pool.query(
        `UPDATE kv_statement SET status = 'closed', total = $3, total_kg = $4, closed_at = NOW(), closed_by = $2, updated_at = NOW()
         WHERE id = $1 AND status = 'draft' RETURNING *`,
        [st.id, user.username, money(g.total), round1(g.kg)]);
    if (!rs.rowCount) throw new KvError(CODES.INVALID_TRANSITION, 'Bảng kê đã chốt');
    await db.log(user.username, 'Chốt bảng kê', 'kv.statement', {id: st.id, period: st.period, relation: st.relation, party: st.party});
    return rs.rows[0];
}

async function respond(db, st, user, {status, items}){
    if (st.status !== ST.CLOSED) throw new KvError(CODES.INVALID_TRANSITION, 'Chỉ phản hồi được bảng kê đã chốt, chưa phản hồi');
    const client = await db.pool.connect();
    try {
        await client.query('BEGIN');
        let disputed = false;
        for (const it of items || []){
            if (!['agree', 'dispute'].includes(it.status)) throw new KvError(CODES.VALIDATION, 'Phản hồi: agree | dispute');
            if (it.status === 'dispute') disputed = true;
            await client.query(
                `INSERT INTO kv_statement_feedback (id, statement, charge, status, note, by_user, created_at, updated_at)
                 VALUES ($1,$2,$3,$4,$5,$6,NOW(),NOW())`,
                [crypto.randomUUID(), st.id, it.charge || null, it.status, it.note || null, user.username]);
        }
        const to = status === 'confirmed' || !disputed ? 'confirmed' : 'disputed';
        await client.query('UPDATE kv_statement SET status = $2, responded_at = NOW(), updated_at = NOW() WHERE id = $1', [st.id, to]);
        await client.query('COMMIT');
        await db.log(user.username, 'Phản hồi bảng kê', 'kv.statement', {id: st.id, status: to, items: (items || []).length});
        return {id: st.id, status: to};
    } catch (e){
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
}

/** Dòng điều chỉnh do Đối soát ghi tay vào kỳ chưa chốt (YCBS-01 §6.3 "lượt khác", §6.4 sửa sai kỳ trước). */
async function addAdjustment(db, user, d){
    const note = String(d.note || '').trim();
    if (!note) throw new KvError(CODES.VALIDATION, 'Dòng điều chỉnh phải có ghi chú');
    const p = d.period || period(new Date());
    const closed = await db.pool.query("SELECT 1 FROM kv_statement WHERE period = $1 AND status NOT IN ('draft', 'provisional') LIMIT 1", [p]);
    if (closed.rowCount) throw new KvError(CODES.LOCKED, `Kỳ ${p} đã chốt — ghi điều chỉnh vào kỳ sau`);
    const kg = round1(d.weight_kg || 0);
    const id = crypto.randomUUID();
    await db.pool.query(
        `INSERT INTO kv_charge (id, request, kind, occurred_at, owner, partner, weight_kg, btcom_price, btcom_amount, partner_price,
            partner_amount, period, note, created_by, created_at, updated_at)
         VALUES ($1,$2,'adjustment',NOW(),$3,$4,$5,NULL,$6,NULL,$7,$8,$9,$10,NOW(),NOW())`,
        [id, d.request || null, d.owner || null, d.partner || null, kg, money(d.btcom_amount || 0), money(d.partner_amount || 0), p, note, user.username]);
    await db.log(user.username, 'Ghi dòng điều chỉnh bảng kê', 'kv.charge', {id, period: p, note});
    return {id, period: p};
}

/**
 * Việc hằng ngày (01:30 giờ Việt Nam): lập Nháp mọi kỳ trước còn thiếu (tự bù, không phụ thuộc ngày); quá 05 ngày làm việc từ khi
 * chốt mà chưa phản hồi -> chấp thuận.
 */
async function monthlyJob(db, now = new Date()){
    const drafted = await draftPending(db.pool, now);
    const hol = await calendar.holidays(db.pool);
    const closed = (await db.pool.query("SELECT id, closed_at FROM kv_statement WHERE status = 'closed'")).rows;
    let auto = 0;
    for (const s of closed){
        if (calendar.workingDaysBetween(s.closed_at, now, hol) >= AUTO_ACCEPT_DAYS){
            await db.pool.query("UPDATE kv_statement SET status = 'auto_accepted', updated_at = NOW() WHERE id = $1 AND status = 'closed'", [s.id]);
            auto++;
        }
    }
    return {drafted: drafted.created, updated: drafted.updated, auto};
}

/** Hạn phản hồi: thời điểm chốt + 05 ngày làm việc (07:00–19:00, trừ Chủ nhật và ngày lễ). */
function responseDeadline(closedAt, holidaySet){
    const dayMs = (calendar.WORK_END_H - calendar.WORK_START_H) * 3600 * 1000;
    return calendar.addWorkingMs(closedAt, AUTO_ACCEPT_DAYS * dayMs, holidaySet);
}

/** Bảng giá mặc định khi cài (D15) — chỉ khi chưa có dòng nào. */
async function ensureDefaultTariffs(pool){
    for (const rel of Object.values(RELATIONS)){
        const has = await pool.query('SELECT 1 FROM kv_tariff WHERE relation = $1 LIMIT 1', [rel]);
        if (has.rowCount) continue;
        await pool.query(
            `INSERT INTO kv_tariff (id, relation, party, price_per_kg, valid_from, created_by, created_at, updated_at)
             VALUES ($1, $2, NULL, $3, '2026-10-01', 'system', NOW(), NOW())`, [crypto.randomUUID(), rel, DEFAULT_PRICE[rel]]);
    }
}

module.exports = {RELATIONS, DEFAULT_PRICE, CHARGEABLE, KINDS, ST, LOCK, AUTO_ACCEPT_DAYS, CP_AT, priceAt, weightOf, buildCharge,
    insertCharge, recordCharge, refreshMv, chargeGroups, inTransaction,
    upsertStatements, draftPending, upsertProvisional, refreshJob, normalizeFilters, totalsOf, statementLines, closeStatement, respond,
    addAdjustment, monthlyJob, responseDeadline, ensureDefaultTariffs, period, vnPeriod, vnDate, prevPeriod, periodText};
