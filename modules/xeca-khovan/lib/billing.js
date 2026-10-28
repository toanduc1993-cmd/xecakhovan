/**
 * Khối lượng, bảng giá, lượt tính phí, bảng kê tháng (YCBS-01 §6, SPEC-ycbs01 §7).
 *  - Lượt phí ghi trong transaction của b18 (giao / giao không được / trả về kho) — recordCharge(client, …).
 *  - Bảng kê đọc qua materialized view kv_mv_charge_month (lib/schema.js), không tính trên bảng nghiệp vụ.
 * Còn mở (SPEC-ycbs01 §18): bảng "lượt tính phí" của YCBS-01 lệch cột — tạm tính cả hai quan hệ cho mọi lượt có phí.
 */
const crypto = require('crypto');
const calendar = require('./calendar');
const {vndWords} = require('./vnd-words');
const {KvError, CODES} = require('./errors');

const RELATIONS = {BTCOM: 'btcom_xeca', PARTNER: 'xeca_partner'};
const DEFAULT_PRICE = {[RELATIONS.BTCOM]: 1508, [RELATIONS.PARTNER]: 1400}; // D15, đồng/kg gồm VAT
const AUTO_ACCEPT_DAYS = 5; // YCBS-01 §6.4: quá 05 ngày làm việc không phản hồi = chấp thuận

const round1 = n => Math.round(Number(n || 0) * 10) / 10;
const money = n => Math.round(Number(n || 0));

function period(d){
    const t = new Date(new Date(d).getTime() + 7 * 3600 * 1000);
    return t.toISOString().slice(0, 7);
}

/** Đơn giá hiệu lực tại [at]: ưu tiên dòng riêng của bên (party), rồi dòng chung. */
async function priceAt(client, relation, party, at){
    const day = new Date(new Date(at).getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10);
    const rs = await client.query(
        `SELECT price_per_kg FROM kv_tariff WHERE relation = $1 AND (party = $2 OR party IS NULL)
           AND valid_from <= $3::date AND (valid_to IS NULL OR valid_to >= $3::date)
         ORDER BY (party IS NULL), valid_from DESC LIMIT 1`, [relation, party == null ? null : String(party), day]);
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
 * Ghi lượt phí của b18 trong transaction.
 * @param {string} kind delivered | failed_attempt | returned
 * @param {{req, lines, cpLines, hub, at: Date, by}} ctx — cpLines: số thực tế của lượt (giao / mang đi)
 * @returns {object|null} lượt đã ghi (null nếu lượt không tính phí, D12)
 */
async function recordCharge(client, kind, ctx){
    const {req, lines, hub, at, by} = ctx;
    // Khối lượng mang đi = toàn bộ số đã xuất kho b17 (dòng KV2 đã đúng số lệnh).
    const carried = round1(lines.reduce((s, l) => s + Number(l.weight || 0), 0));
    let weight;
    let chargeKind = kind;
    const attempts = Number(req.delivery_attempts || 0);
    if (kind === 'delivered'){
        weight = weightOf(lines, ctx.cpLines || []);
    } else if (kind === 'failed_attempt'){
        // Lượt giao không được thứ attempts+1: lần đầu (giao lại lần 1) không tính phí; từ lần 2 tính như một lượt đi mới (D12).
        if (attempts + 1 < 2) return null;
        chargeKind = 'redelivery';
        weight = carried;
    } else if (kind === 'returned'){
        weight = carried;
    } else {
        throw new Error(`Loại lượt phí lạ: ${kind}`);
    }
    if (!(weight > 0)) return null;
    const partner = (hub && hub.partner) || null;
    const bp = (await priceAt(client, RELATIONS.BTCOM, req.owner, at)) ?? DEFAULT_PRICE[RELATIONS.BTCOM];
    const pp = (await priceAt(client, RELATIONS.PARTNER, partner, at)) ?? DEFAULT_PRICE[RELATIONS.PARTNER];
    const row = {
        id: crypto.randomUUID(), request: req.id, kind: chargeKind, attempt_no: attempts + 1, occurred_at: at.toISOString(),
        owner: req.owner, partner, weight_kg: weight, btcom_price: bp, btcom_amount: money(weight * bp),
        partner_price: pp, partner_amount: money(weight * pp), period: period(at), created_by: by,
    };
    await client.query(
        `INSERT INTO kv_charge (id, request, kind, attempt_no, occurred_at, owner, partner, weight_kg, btcom_price, btcom_amount,
            partner_price, partner_amount, period, created_by, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,NOW(),NOW())`,
        [row.id, row.request, row.kind, row.attempt_no, row.occurred_at, row.owner, row.partner, row.weight_kg, row.btcom_price,
            row.btcom_amount, row.partner_price, row.partner_amount, row.period, row.created_by]);
    return row;
}

async function refreshMv(pool){
    await pool.query('REFRESH MATERIALIZED VIEW kv_mv_charge_month');
}

/** Lập (hoặc cập nhật bản nháp) bảng kê của [p] cho mọi bên có lượt phí. Bảng kê đã chốt không đụng tới. */
async function draftStatements(pool, p){
    await refreshMv(pool);
    const groups = (await pool.query(
        `SELECT relation, party, SUM(amount) AS total, SUM(weight_kg) AS kg FROM kv_mv_charge_month WHERE period = $1
         GROUP BY relation, party`, [p])).rows;
    for (const g of groups){
        await pool.query(
            `INSERT INTO kv_statement (id, relation, party, period, status, total, total_kg, created_at, updated_at)
             VALUES ($1,$2,$3,$4,'draft',$5,$6,NOW(),NOW())
             ON CONFLICT (relation, party, period) DO UPDATE SET total = $5, total_kg = $6, updated_at = NOW()
             WHERE kv_statement.status = 'draft'`,
            [crypto.randomUUID(), g.relation, g.party, p, money(g.total), round1(g.kg)]);
    }
    return groups.length;
}

/** Dòng bảng kê + phần thông tin + phản hồi. */
async function statementLines(pool, st){
    const lines = (await pool.query(
        `SELECT * FROM kv_mv_charge_month WHERE period = $1 AND relation = $2 AND COALESCE(party, '') = COALESCE($3, '')
         ORDER BY occurred_at`, [st.period, st.relation, st.party])).rows;
    const info = (await pool.query(
        `SELECT r.code, r.status, d.no AS bbcl_no, d.step FROM kv_request r LEFT JOIN kv_document d ON d.request = r.id AND d.kind = 'bbcl'
         WHERE to_char(r.updated_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM') = $1 AND (r.status = 'returned' OR d.id IS NOT NULL)
         ORDER BY r.code`, [st.period])).rows;
    const feedback = (await pool.query('SELECT * FROM kv_statement_feedback WHERE statement = $1 ORDER BY created_at', [st.id])).rows;
    const total = lines.reduce((s, l) => s + Number(l.amount), 0);
    return {statement: st, lines, info, feedback, total: money(total), total_words: vndWords(total)};
}

async function closeStatement(db, st, user){
    if (st.status !== 'draft') throw new KvError(CODES.INVALID_TRANSITION, 'Bảng kê đã chốt');
    await draftStatements(db.pool, st.period);
    await db.pool.query(
        "UPDATE kv_statement SET status = 'closed', closed_at = NOW(), closed_by = $2, updated_at = NOW() WHERE id = $1 AND status = 'draft'",
        [st.id, user.username]);
    await db.log(user.username, 'Chốt bảng kê', 'kv.statement', {id: st.id, period: st.period, relation: st.relation, party: st.party});
    return {id: st.id, status: 'closed'};
}

async function respond(db, st, user, {status, items}){
    if (st.status !== 'closed') throw new KvError(CODES.INVALID_TRANSITION, 'Chỉ phản hồi được bảng kê đã chốt, chưa phản hồi');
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
    const closed = await db.pool.query("SELECT 1 FROM kv_statement WHERE period = $1 AND status <> 'draft' LIMIT 1", [p]);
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

/** Job ngày 01: lập bảng kê tháng trước; quá 05 ngày làm việc từ khi chốt mà chưa phản hồi -> chấp thuận. */
async function monthlyJob(db, now = new Date()){
    const prev = new Date(now.getFullYear(), now.getMonth() - 1, 15);
    const drafted = now.getDate() === 1 ? await draftStatements(db.pool, period(prev)) : 0;
    const hol = await calendar.holidays(db.pool);
    const closed = (await db.pool.query("SELECT id, closed_at FROM kv_statement WHERE status = 'closed'")).rows;
    let auto = 0;
    for (const s of closed){
        if (calendar.workingDaysBetween(s.closed_at, now, hol) >= AUTO_ACCEPT_DAYS){
            await db.pool.query("UPDATE kv_statement SET status = 'auto_accepted', updated_at = NOW() WHERE id = $1 AND status = 'closed'", [s.id]);
            auto++;
        }
    }
    return {drafted, auto};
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

module.exports = {RELATIONS, DEFAULT_PRICE, priceAt, weightOf, recordCharge, refreshMv, draftStatements, statementLines,
    closeStatement, respond, addAdjustment, monthlyJob, ensureDefaultTariffs, period};
