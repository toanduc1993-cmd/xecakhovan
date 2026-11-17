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

/**
 * DDL khác (idempotent), chạy sau index của bảng:
 *  - KV2: một phiếu xuất kho OUT chỉ gắn một lệnh đang mở (YCBS-01 §5.6) — chặn cả ở ingest, index là lớp chặn cuối.
 *  - kv_mv_charge_month: bảng kê đọc qua materialized view, không tính trên bảng nghiệp vụ (YCBS-01 §6.4). Mỗi lượt phí
 *    tách thành 2 dòng theo quan hệ (BTCOM → XECA theo chủ hàng, XECA → đối tác theo tên đối tác).
 */
const EXTRA = {
    kv_request: [
        `CREATE UNIQUE INDEX IF NOT EXISTS kv_request_open_out_unique ON kv_request (source_inv_code)
         WHERE leg = 2 AND source_inv_code IS NOT NULL AND status NOT IN ('cancelled', 'archived', 'returned')`,
    ],
    kv_charge: [
        `CREATE MATERIALIZED VIEW IF NOT EXISTS kv_mv_charge_month AS
         SELECT c.id AS charge, c.request, r.code, c.kind, c.attempt_no, c.occurred_at, c.period, 'btcom_xeca'::varchar AS relation,
                c.owner::text AS party, c.weight_kg, c.btcom_price AS price, c.btcom_amount AS amount, c.note
           FROM kv_charge c LEFT JOIN kv_request r ON r.id = c.request
         UNION ALL
         SELECT c.id, c.request, r.code, c.kind, c.attempt_no, c.occurred_at, c.period, 'xeca_partner'::varchar,
                c.partner, c.weight_kg, c.partner_price, c.partner_amount, c.note
           FROM kv_charge c LEFT JOIN kv_request r ON r.id = c.request`,
        'CREATE INDEX IF NOT EXISTS kv_mv_charge_month_period_index ON kv_mv_charge_month (period, relation, party)',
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
    for (const sql of statements(model.tableName)){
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

module.exports = {SEQUENCES, UNIQUE_CONSTRAINTS, INDEXES, EXTRA, indexName, statements, withSchema};
