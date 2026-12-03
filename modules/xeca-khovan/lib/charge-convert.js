/**
 * Chuyển lượt phí đã ghi theo cách cũ sang cách tính từ 01/12/2026 (SPEC-ycbs03-goi-B §2.7). Chạy một lần, lặp lại cho cùng kết quả.
 *  1. Tạo lượt 'stock_in' cho mọi yêu cầu chặng 1 có mốc b12 stock_in từ 01/11/2026 (giờ Việt Nam) mà chưa có lượt nhập kho:
 *     khối lượng từ số thực nhập ở dòng mốc b12, thời điểm = clock.at của mốc, đơn giá hiệu lực tại thời điểm đó.
 *  2. Vô hiệu mọi lượt 'delivered' chưa vô hiệu: THÊM dòng kind 'void' (voids = lượt bị vô hiệu) — kv_charge chỉ thêm, không sửa.
 *  3. Không đụng kỳ đã chốt: lượt mà kỳ có bảng kê khác Tạm tính / Nháp ở một trong hai quan hệ của lượt -> bỏ qua, liệt kê.
 * Mọi thứ chạy trên [client] trong giao dịch của người gọi: chạy thử = ROLLBACK, --apply = COMMIT.
 */
const billing = require('./billing');
const {loadHub} = require('./hubs');

// Mốc nhập kho bước 12 được tạo lượt: từ 01/11/2026 00:00 giờ Việt Nam (quyết định 03/12/2026: tính từ đầu tháng 11/2026; trước đó là 17/11/2026).
// Giữ mốc cố định, không chỉ dựa vào "kỳ chưa chốt": kỳ không có bảng kê nào cũng bị coi là chưa chốt, nên bỏ mốc sẽ tạo lượt phí ngược cho
// mọi mốc b12 của tháng 10/2026 trở về trước. Kỳ đã chốt từ 11/2026 trở đi vẫn bỏ qua như cũ (bước 3).
const SINCE = '2026-10-31T17:00:00Z'; // 01/11/2026 00:00 giờ Việt Nam
const SINCE_TEXT = '01/11/2026 00:00 giờ Việt Nam';
const VOID_NOTE = 'YCBS-03 01/12/2026: giao thành công không còn tính phí (thay bằng lượt nhập kho trung chuyển)';
// Lượt nhập kho do lệnh này tạo KHÔNG ghi chú (ghi chú hiện trên bảng kê gửi đối tác / BTCOM); dấu vết ở created_by (quyết định 01/12/2026).
const OPEN = [billing.ST.PROVISIONAL, billing.ST.DRAFT];

/** Tổng theo (kỳ, quan hệ, bên) của các lượt còn hiệu lực — giống bảng tổng hợp, tính thẳng trên kv_charge. */
async function totals(client){
    const live = "c.kind <> 'void' AND NOT EXISTS (SELECT 1 FROM kv_charge v WHERE v.kind = 'void' AND v.voids = c.id)";
    const rows = (await client.query(
        `SELECT period, relation, party, count(*) FILTER (WHERE kind <> 'adjustment')::int AS n, COALESCE(sum(weight_kg), 0)::float8 AS kg,
                COALESCE(sum(amount), 0)::float8 AS amount
         FROM (SELECT c.period, 'btcom_xeca' AS relation, COALESCE(c.owner::text, '') AS party, c.kind, c.weight_kg, c.btcom_amount AS amount
                 FROM kv_charge c WHERE ${live}
               UNION ALL
               SELECT c.period, 'xeca_partner', COALESCE(c.partner, ''), c.kind, c.weight_kg, c.partner_amount
                 FROM kv_charge c WHERE ${live}) t
         GROUP BY period, relation, party ORDER BY period, relation, party`)).rows;
    return rows.map(r => Object.assign(r, {kg: Math.round(r.kg * 10) / 10, amount: Math.round(r.amount)}));
}

/** Lượt nhập kho còn hiệu lực theo kỳ (số lượt, tổng kg) — để đối chiếu với số thực nhập bước 12 trước khi ghi thật. */
async function stockInTotals(client){
    const rows = (await client.query(
        `SELECT c.period, count(*)::int AS n, COALESCE(sum(c.weight_kg), 0)::float8 AS kg FROM kv_charge c
         WHERE c.kind = 'stock_in' AND NOT EXISTS (SELECT 1 FROM kv_charge v WHERE v.kind = 'void' AND v.voids = c.id)
         GROUP BY c.period ORDER BY c.period`)).rows;
    return rows.map(r => Object.assign(r, {kg: Math.round(r.kg * 10) / 10}));
}

/** Khoá (quan hệ|bên|kỳ) của bảng kê đã chốt (trạng thái khác Tạm tính / Nháp). */
async function closedKeys(client){
    const rows = (await client.query(
        "SELECT relation, COALESCE(party, '') AS party, period FROM kv_statement WHERE status <> ALL($1)", [OPEN])).rows;
    return new Set(rows.map(r => `${r.relation}|${r.party}|${r.period}`));
}

function touchesClosed(closed, ch){
    return closed.has(`btcom_xeca|${ch.owner == null ? '' : String(ch.owner)}|${ch.period}`)
        || closed.has(`xeca_partner|${ch.partner == null ? '' : ch.partner}|${ch.period}`);
}

/**
 * @returns {{created, voided, skipped: Array<{code, kind, period, reason}>, before, after, stockIns: Array<{period, n, kg}>}}
 */
async function convert(client, {by = 'ycbs03-convert'} = {}){
    const before = await totals(client);
    const closed = await closedKeys(client);
    const skipped = [];
    let created = 0;
    let voided = 0;

    // 1. Lượt nhập kho từ mốc b12.
    const cands = (await client.query(
        `SELECT r.id, r.code, r.owner, r.hub, cp.id AS checkpoint, cp.at
         FROM kv_request r
         JOIN LATERAL (SELECT cp.id, (${billing.CP_AT}) AS at FROM kv_checkpoint cp
                        WHERE cp.request = r.id AND cp.step = 12 AND cp.action = 'stock_in' ORDER BY cp.server_time, cp.id LIMIT 1) cp ON true
         WHERE r.leg = 1 AND cp.at >= $1::timestamptz
           AND NOT EXISTS (SELECT 1 FROM kv_charge c WHERE c.request = r.id AND c.kind = 'stock_in')
         ORDER BY cp.at, r.code`, [SINCE])).rows;
    for (const c of cands){
        const lines = (await client.query('SELECT * FROM kv_request_line WHERE request = $1', [c.id])).rows;
        const cpLines = (await client.query('SELECT request_line, qty FROM kv_checkpoint_line WHERE checkpoint = $1', [c.checkpoint])).rows;
        const weight = billing.weightOf(lines, cpLines);
        const period = billing.vnPeriod(c.at);
        if (!(weight > 0)){
            skipped.push({code: c.code, kind: 'stock_in', period, reason: 'khối lượng nhập kho bằng 0'});
            continue;
        }
        const hub = await loadHub(client, c.hub);
        const row = await billing.buildCharge(client, {kind: 'stock_in', req: c, hub, weight, attemptNo: 1, at: c.at, by});
        if (touchesClosed(closed, row)){
            skipped.push({code: c.code, kind: 'stock_in', period, reason: 'kỳ đã chốt'});
            continue;
        }
        if (await billing.insertCharge(client, row)) created++;
    }

    // 2. Vô hiệu lượt giao thành công cũ (thêm dòng void, không sửa dòng cũ).
    const delivered = (await client.query(
        `SELECT c.*, r.code FROM kv_charge c LEFT JOIN kv_request r ON r.id = c.request
         WHERE c.kind = 'delivered' AND NOT EXISTS (SELECT 1 FROM kv_charge v WHERE v.kind = 'void' AND v.voids = c.id)
         ORDER BY c.occurred_at, c.id`)).rows;
    for (const d of delivered){
        if (touchesClosed(closed, d)){
            skipped.push({code: d.code, kind: 'delivered', period: d.period, reason: 'kỳ đã chốt'});
            continue;
        }
        const rs = await client.query(
            `INSERT INTO kv_charge (id, request, kind, attempt_no, occurred_at, owner, partner, weight_kg, btcom_price, btcom_amount,
                partner_price, partner_amount, period, note, created_by, voids, created_at, updated_at)
             SELECT $1::uuid, $2::uuid, 'void', NULL, NOW(), $3::integer, $4::varchar, 0, NULL, 0, NULL, 0, $5::varchar, $6::varchar,
                    $7::varchar, $8::uuid, NOW(), NOW()
             WHERE NOT EXISTS (SELECT 1 FROM kv_charge v WHERE v.kind = 'void' AND v.voids = $8::uuid)`,
            [require('crypto').randomUUID(), d.request, d.owner, d.partner, d.period, VOID_NOTE, by, d.id]);
        voided += rs.rowCount;
    }

    const after = await totals(client);
    return {created, voided, skipped, before, after, stockIns: await stockInTotals(client)};
}

/** Bảng so sánh trước / sau theo (kỳ, quan hệ, bên) — dùng để in. */
function compare(before, after){
    const key = r => `${r.period}|${r.relation}|${r.party}`;
    const map = new Map();
    for (const r of before) map.set(key(r), {period: r.period, relation: r.relation, party: r.party, before: r, after: null});
    for (const r of after){
        const k = key(r);
        if (!map.has(k)) map.set(k, {period: r.period, relation: r.relation, party: r.party, before: null, after: r});
        else map.get(k).after = r;
    }
    const zero = {n: 0, kg: 0, amount: 0};
    return [...map.values()].sort((a, b) => key(a).localeCompare(key(b)))
        .map(x => Object.assign(x, {before: x.before || zero, after: x.after || zero}));
}

module.exports = {SINCE, SINCE_TEXT, VOID_NOTE, totals, stockInTotals, closedKeys, touchesClosed, convert, compare};
