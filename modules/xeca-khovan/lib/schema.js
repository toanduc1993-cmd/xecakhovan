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
        {columns: ['created_at']}, {columns: ['status', 'leg']}],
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
    return out;
}

async function ensureSchema(model){
    for (const sql of statements(model.tableName)){
        if (model.db.dryrun){
            // Chỉ báo khi thực sự thiếu (dry-run không ghi).
            const name = (sql.match(/(?:SEQUENCE|INDEX) IF NOT EXISTS (\S+)|conname = '([^']+)'/) || []).slice(1).find(Boolean);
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

module.exports = {SEQUENCES, UNIQUE_CONSTRAINTS, INDEXES, indexName, statements, withSchema};
