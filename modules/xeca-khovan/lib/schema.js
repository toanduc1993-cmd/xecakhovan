/**
 * Phần schema ngoài cột của bảng kv_* — sequence, unique nhiều cột, index — chạy sau sync()/init() của model.
 * Bảng kv_* tạo/cập nhật bằng `node scripts/setup.js db --sync -M xeca-khovan` (hoặc `-m kv.<model>`).
 * Tên trùng tên migration kv-core đã tạo (node-pg-migrate: <bảng>_<cột>_index) -> DB cũ không bị tạo trùng.
 * `--dryrun` chỉ in lệnh, không ghi.
 */
const SEQUENCES = {
    kv_trip: ['kv_trip_code_seq'],
    kv_request: ['kv_request_code_seq'],
};

const UNIQUE_CONSTRAINTS = {
    kv_request: [{name: 'kv_request_source_uniq', columns: ['source_system', 'source_id']}],
};

const INDEXES = {
    kv_trip: [{columns: ['driver']}, {columns: ['vehicle']}, {columns: ['hub']}, {columns: ['created_at']}, {columns: ['delivery_date']}],
    kv_request: [{columns: ['owner']}, {columns: ['sn_driver']}, {columns: ['hn_driver']}, {columns: ['trip']}, {columns: ['hub']},
        {columns: ['created_at']}, {columns: ['status', 'leg']}, {columns: ['group_code']}],
    kv_request_line: [{columns: ['request']}, {columns: ['created_at']}],
    kv_checkpoint: [{columns: ['request', 'step']}, {columns: ['created_at']}],
    kv_checkpoint_line: [{columns: ['checkpoint']}, {columns: ['request_line']}, {columns: ['created_at']}],
    kv_outbox: [{columns: ['request', 'seq'], unique: true}, {columns: ['status']}, {columns: ['created_at']}],
    kv_inbox: [{columns: ['request']}, {columns: ['created_at']}],
    // ON CONFLICT (token, username) trong kv.device.register cần UNIQUE này.
    kv_hub: [{columns: ['created_at']}],
    // Người thuộc kho trung chuyển (SPEC §2c): tra theo party mỗi request.
    kv_hub_user: [{columns: ['hub', 'party'], unique: true}, {columns: ['party']}, {columns: ['created_at']}],
    kv_device: [{columns: ['token', 'username'], unique: true}, {columns: ['party_id']}, {columns: ['created_at']}],
    // (request, party, version) duy nhất: job kv-notify chạy lại không tạo trùng thông báo / lịch nhắc.
    kv_notice: [{columns: ['request', 'party_id', 'version_at_send'], unique: true}, {columns: ['party_id']},
        {columns: ['created_at']}],
    // YCBS-01 (SPEC-ycbs01 §3.2)
    kv_document: [{columns: ['request', 'kind']}, {columns: ['created_at']}],
    kv_document_print: [{columns: ['document']}, {columns: ['created_at']}],
    kv_document_file: [{columns: ['document']}, {columns: ['created_at']}],
    kv_tariff: [{columns: ['relation', 'valid_from']}, {columns: ['created_at']}],
    kv_charge: [{columns: ['request']}, {columns: ['period']}, {columns: ['created_at']}],
    kv_statement: [{columns: ['period']}, {columns: ['created_at']}],
    kv_statement_feedback: [{columns: ['statement']}, {columns: ['charge']}, {columns: ['created_at']}],
    kv_holiday: [{columns: ['created_at']}],
    kv_owner: [{columns: ['created_at']}],
    // Mỗi (yêu cầu, quy tắc, mốc) chỉ gửi cảnh báo một lần (YCBS-01 §9.3).
    kv_alert: [{columns: ['request', 'rule', 'milestone'], unique: true}, {columns: ['created_at']}],
};

// Bảng tổng hợp đang có là bản cũ (thiếu cột của YCBS-03 gói B, cách tính từ 01/12/2026; thiếu cột số kiện của Gói C) -> sẽ được tạo lại.
const MV_OUTDATED = `to_regclass('kv_mv_charge_month') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_attribute
    WHERE attrelid = 'kv_mv_charge_month'::regclass AND attname = 'packs' AND NOT attisdropped)`;

/**
 * Một lượt phí -> một dòng cho mỗi quan hệ. Bên rỗng là '' (không NULL) để nhóm và so khớp bảng kê không lập trùng.
 * Bỏ dòng 'void' và lượt đã bị vô hiệu (SPEC-ycbs03-goi-B §2.7). Chặng 1 (nhập kho): số tờ khai chưa huỷ mới nhất,
 * source_inv_code = mã phiếu chuyển kho; chặng 2 (lượt phụ b18): source_inv_code = mã phiếu xuất kho, drop_name = bưu điện.
 */
const MV_SELECT = (relation, partyExpr, price, amount) => `
         SELECT c.id AS charge, c.request, r.code, r.leg, r.source_inv_code, r.drop_point->>'name' AS drop_name,
                (SELECT d.no FROM kv_document d WHERE d.request = c.request AND d.kind = 'tokhai' AND d.status <> 'cancelled'
                  ORDER BY d.created_at DESC LIMIT 1) AS tokhai_no,
                h.name AS hub_name, c.kind, c.attempt_no,
                c.occurred_at, to_char(c.occurred_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS occurred_date, c.period,
                '${relation}'::varchar AS relation, COALESCE(${partyExpr}, '') AS party, c.weight_kg, ${price} AS price,
                ${amount} AS amount, c.note,
                -- YCBS-03 Gói C: số kiện = số thực nhận ghi ở b12 / số thực giao ở b18 (mới nhất), không có thì tính theo quy cách
                -- (thùng nguyên + kiện gom lẻ, hoặc tổng sửa tay); thiếu quy cách -> NULL. Chỉ hiển thị, không dùng để tính tiền.
                COALESCE(
                  (SELECT (k.meta->'packs'->>'received')::int FROM kv_checkpoint k
                    WHERE k.request = c.request AND k.action IN ('stock_in', 'deliver', 'return_to_warehouse') AND k.meta ? 'packs'
                    ORDER BY k.server_time DESC LIMIT 1),
                  (SELECT CASE WHEN r.meta->'packs' ? 'total' THEN (r.meta->'packs'->>'total')::int
                               WHEN bool_or(COALESCE(l.pack_size, 0) <= 0 AND l.qty > 0) THEN NULL
                               ELSE (COALESCE(SUM(FLOOR(ROUND(l.qty / NULLIF(l.pack_size, 0), 3))) FILTER (WHERE l.qty > 0), 0)
                                     + COALESCE((r.meta->'packs'->>'loose')::int, 0))::int END
                     FROM kv_request_line l WHERE l.request = c.request)) AS packs
           FROM kv_charge c LEFT JOIN kv_request r ON r.id = c.request LEFT JOIN kv_hub h ON h.id = r.hub
          WHERE c.kind <> 'void' AND NOT EXISTS (SELECT 1 FROM kv_charge v WHERE v.kind = 'void' AND v.voids = c.id)`;

/**
 * DDL khác (idempotent), chạy sau index của bảng. Phần tử là chuỗi SQL, hoặc {sql, pending}: pending là biểu thức SQL
 * trả true khi lệnh còn phải chạy — dùng cho --dryrun với lệnh không kiểm được theo tên (khối DO, tạo lại).
 *  - KV2: một phiếu xuất kho OUT chỉ gắn một lệnh đang mở (YCBS-01 §5.6) — chặn cả ở ingest, index là lớp chặn cuối.
 *  - kv_mv_charge_month: bảng kê đọc qua materialized view, không tính trên bảng nghiệp vụ (YCBS-01 §6.4). Mỗi lượt phí
 *    tách thành 2 dòng theo quan hệ (BTCOM → XECA theo chủ hàng, XECA → đối tác theo tên đối tác).
 *    YCBS-03 gói B: thêm cột bảng chi tiết; chỉ mục duy nhất (charge, relation) để REFRESH ... CONCURRENTLY (không chặn
 *    người đang đọc).
 *  - kv_statement: một bảng kê cho mỗi (quan hệ, bên, kỳ), coi bên NULL và '' là một — UNIQUE(relation, party, period)
 *    của model không chặn được trùng khi party NULL. Chỉ tạo khi chưa có dòng trùng (không vá dữ liệu): có trùng thì cảnh báo.
 */
const EXTRA = {
    kv_statement: [
        {sql: `DO $$ BEGIN
            IF to_regclass('kv_statement_relation_party_period_unique') IS NULL THEN
              IF EXISTS (SELECT 1 FROM kv_statement GROUP BY relation, COALESCE(party, ''), period HAVING count(*) > 1) THEN
                RAISE WARNING 'kv_statement có bảng kê trùng (quan hệ, bên, kỳ) — chưa tạo chỉ mục duy nhất, xem SPEC-ycbs03-goi-B §2.1';
              ELSE
                CREATE UNIQUE INDEX kv_statement_relation_party_period_unique ON kv_statement (relation, (COALESCE(party, '')), period);
              END IF;
            END IF; END $$`,
        pending: "to_regclass('kv_statement_relation_party_period_unique') IS NULL"},
    ],
    kv_request: [
        `CREATE UNIQUE INDEX IF NOT EXISTS kv_request_open_out_unique ON kv_request (source_inv_code)
         WHERE leg = 2 AND source_inv_code IS NOT NULL AND status NOT IN ('cancelled', 'archived', 'returned')`,
    ],
    kv_charge: [
        // SPEC-ycbs03-goi-B §2.7: một lượt nhập kho cho mỗi yêu cầu chặng 1; mỗi lượt bị vô hiệu tối đa một lần.
        "CREATE UNIQUE INDEX IF NOT EXISTS kv_charge_stock_in_unique ON kv_charge (request) WHERE kind = 'stock_in'",
        "CREATE UNIQUE INDEX IF NOT EXISTS kv_charge_void_unique ON kv_charge (voids) WHERE kind = 'void'",
        // Bản cũ thiếu cột -> xoá để tạo lại (bảng dẫn xuất từ kv_charge, không mất dữ liệu; chặn người đọc vài giây, một lần).
        {sql: `DO $$ BEGIN
            IF ${MV_OUTDATED} THEN
              DROP MATERIALIZED VIEW kv_mv_charge_month;
            END IF; END $$`, pending: MV_OUTDATED},
        {sql: `CREATE MATERIALIZED VIEW IF NOT EXISTS kv_mv_charge_month AS${MV_SELECT('btcom_xeca', 'c.owner::text', 'c.btcom_price', 'c.btcom_amount')}
         UNION ALL${MV_SELECT('xeca_partner', 'c.partner', 'c.partner_price', 'c.partner_amount')}`,
        pending: `to_regclass('kv_mv_charge_month') IS NULL OR (${MV_OUTDATED})`},
        {sql: 'CREATE UNIQUE INDEX IF NOT EXISTS kv_mv_charge_month_charge_relation_unique ON kv_mv_charge_month (charge, relation)',
            pending: `to_regclass('kv_mv_charge_month_charge_relation_unique') IS NULL OR (${MV_OUTDATED})`},
        {sql: 'CREATE INDEX IF NOT EXISTS kv_mv_charge_month_period_index ON kv_mv_charge_month (period, relation, party)',
            pending: `to_regclass('kv_mv_charge_month_period_index') IS NULL OR (${MV_OUTDATED})`},
    ],
};

function indexName(table, spec){
    return spec.name || `${table}_${spec.columns.join('_')}${spec.unique ? '_unique' : ''}_index`;
}

/** Lệnh DDL (idempotent) cho 1 bảng, theo thứ tự chạy. */
function statements(table){
    const out = [];
    for (const seq of SEQUENCES[table] || []) out.push(`CREATE SEQUENCE IF NOT EXISTS ${seq}`);
    for (const u of UNIQUE_CONSTRAINTS[table] || []){
        out.push(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${u.name}') THEN ` +
            `ALTER TABLE ${table} ADD CONSTRAINT ${u.name} UNIQUE (${u.columns.join(', ')}); END IF; END $$`);
    }
    for (const spec of INDEXES[table] || []){
        out.push(`CREATE ${spec.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${indexName(table, spec)} ON ${table} (${spec.columns.join(', ')})`);
    }
    out.push(...(EXTRA[table] || []));
    return out;
}

async function ensureSchema(model){
    for (const st of statements(model.tableName)){
        const sql = typeof st === 'string' ? st : st.sql;
        if (model.db.dryrun && typeof st !== 'string'){
            // Lệnh có câu kiểm riêng: chỉ in khi còn phải chạy.
            const r = await model.pool.query(`SELECT (${st.pending}) AS need`);
            if (r.rows[0].need) console.log(`${model.name} ${sql}`);
            continue;
        }
        if (model.db.dryrun){
            // Chỉ báo khi thực sự thiếu (dry-run không ghi).
            const name = (sql.match(/(?:SEQUENCE|INDEX|VIEW) IF NOT EXISTS (\S+)|conname = '([^']+)'/) || []).slice(1).find(Boolean);
            const exists = await model.pool.query('SELECT to_regclass($1) IS NOT NULL OR EXISTS (SELECT 1 FROM pg_constraint WHERE conname = $1) AS ok', [name]);
            if (!exists.rows[0].ok) console.log(`${model.name} ${sql}`);
            continue;
        }
        await model.pool.query(sql);
    }
}

/** Gắn phần schema ngoài cột vào sau sync()/init() của model kv.*. */
function withSchema(ModelClass){
    const baseSync = ModelClass.prototype.sync;
    const baseInit = ModelClass.prototype.init;
    ModelClass.prototype.sync = async function(){
        await baseSync.call(this);
        await ensureSchema(this);
    };
    ModelClass.prototype.sync.dryrunSafe = true; // core/db dryrun_skip: sync gốc + ensureSchema đều tôn trọng db.dryrun
    ModelClass.prototype.init = async function(){
        await baseInit.call(this);
        await ensureSchema(this);
    };
    return ModelClass;
}

module.exports = {SEQUENCES, UNIQUE_CONSTRAINTS, INDEXES, EXTRA, MV_OUTDATED, indexName, statements, withSchema};
