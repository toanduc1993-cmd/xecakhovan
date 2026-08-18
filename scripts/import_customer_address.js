/**
 * Import địa chỉ (res.address) từ file JSON và gắn vào khách hàng (wh.customer).
 *
 * Nguồn dữ liệu: scripts/dia-chi-db/res-address.json — sinh bởi
 * scripts/dia-chi-db/build_address_import.py (tách địa chỉ thô + map xã/tỉnh
 * theo res_address_entity). Các địa chỉ "cần review" KHÔNG nằm trong file này,
 * sẽ nhập tay sau.
 *
 * Hành vi:
 *   - Địa chỉ: tìm theo (ward_id, line1); chưa có thì tạo. Không tạo trùng.
 *   - Khách hàng: tìm theo code; chưa có thì TẠO MỚI rồi gắn địa chỉ.
 *   - Khách đã có địa chỉ: MẶC ĐỊNH BỎ QUA (không ghi đè). Muốn ghi đè: --overwrite.
 *   - Idempotent: chạy lại không tạo trùng, không đổi gì thêm.
 *
 * Log: mỗi thao tác ghi 1 dòng JSONL, ghi ngay lập tức (crash giữa chừng vẫn
 * rollback được). Mỗi thao tác gắn địa chỉ đều lưu giá trị TRƯỚC KHI GẮN
 * (address, address_raw) để hoàn tác.
 *
 * Chạy standalone trên server production (đọc config của server qua SA_CONFIG):
 *   SA_CONFIG=production node scripts/import_customer_address.js              # xem trước (dry-run)
 *   SA_CONFIG=production node scripts/import_customer_address.js --apply      # chạy thật
 *   SA_CONFIG=production node scripts/import_customer_address.js --apply --overwrite
 *
 * Hoàn tác:
 *   SA_CONFIG=production node scripts/import_customer_address.js --rollback <file.jsonl>
 *   SA_CONFIG=production node scripts/import_customer_address.js --rollback <file.jsonl> --apply
 *
 * Tuỳ chọn:
 *   --data <path>   file dữ liệu (mặc định scripts/dia-chi-db/res-address.json)
 *   --log <path>    file log (mặc định scripts/dia-chi-db/logs/import-address-<ts>.jsonl)
 *   --limit <n>     chỉ xử lý n bản ghi địa chỉ đầu tiên (để thử trên production)
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const core = require('template-core');
const DB = require('template-core/db');
const Auth = require('template-core/auth');
const Navigation = require('template-core/lib/nav');
const modules = require('template-core/module');
const logger = require('template-core/services/logger');

const SYS = { user: { username: 'system', admin: true } };
const DEFAULT_DATA = path.resolve(__dirname, 'dia-chi-db/res-address.json');
const LOG_DIR = path.resolve(__dirname, 'dia-chi-db/logs');

function parseArgs(argv) {
    const opts = { apply: false, overwrite: false, data: DEFAULT_DATA, log: null, rollback: null, limit: 0 };
    for (let i = 2; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--apply') opts.apply = true;
        else if (a === '--overwrite') opts.overwrite = true;
        else if (a === '--data') opts.data = path.resolve(argv[++i]);
        else if (a === '--log') opts.log = path.resolve(argv[++i]);
        else if (a === '--rollback') opts.rollback = path.resolve(argv[++i]);
        else if (a === '--limit') opts.limit = parseInt(argv[++i], 10) || 0;
        else if (a === '--help' || a === '-h') opts.help = true;
        else throw new Error(`Tham số không hiểu: ${a}`);
    }
    return opts;
}

function stamp() {
    const d = new Date();
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Ghi log dạng JSONL, flush ngay từng dòng để crash giữa chừng vẫn rollback được. */
class ActionLog {
    constructor(file, enabled) {
        this.file = file;
        this.enabled = enabled;
        this.count = 0;
        if (enabled) {
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, '', 'utf8');
        }
    }
    write(entry) {
        this.count++;
        if (!this.enabled) return;
        entry.ts = new Date().toISOString();
        fs.appendFileSync(this.file, JSON.stringify(entry) + '\n', 'utf8');
    }
}

async function bootstrap(name) {
    const app = { config };
    app.getContext = () => undefined;
    app.attachContext = (_c, next) => next();
    process.env.NODE_ENV = config.env;
    core.current_app = app;
    app.log = logger;
    app.config.log.path = 'console';
    // config dev để 'debug' -> in mọi câu SQL, lấp mất output của script.
    if (app.config.log.level === 'debug' || app.config.log.level === 'trace') {
        app.config.log.level = 'info';
    }
    app.log.init(app.config.log);
    app.logger = app.log.getLogger(name);
    app.auth = new Auth(app, app.config.security);
    app.navigation = new Navigation();
    app.portalnav = new Navigation();
    const db = new DB(app);
    await db.connect(app.config.database);
    app.db = db;
    await modules.load(app, app.config.modules);
    return { app, db };
}

const normName = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Phân giải tỉnh/xã theo TÊN trên chính res_address_entity của server đích.
 *
 * KHÔNG tin id trong file: id trong address-entity.csv là của DB nơi export, DB
 * khác có thể đánh id hoàn toàn khác (đã gặp: id 11393 = "Phường Hoàn Kiếm" ở
 * bản export nhưng = "Phường Đống Đa" ở DB khác). Ghi theo id lệch = sai toàn bộ
 * tỉnh/xã. Id trong file chỉ dùng để đối chiếu và báo cáo.
 */
async function resolveEntities(db, records) {
    const Entity = db.getModel('res.address.entity', SYS);
    const all = await Entity.search([['country', '=', 'vnm']], { limit: 100000 });

    const provinces = new Map();   // tên chuẩn hoá -> entity
    const wardsByProvince = new Map(); // province id -> Map(tên chuẩn hoá -> [entity])
    for (const e of all) {
        if (!e.parent) provinces.set(normName(e.name), e);
    }
    for (const e of all) {
        if (!e.parent) continue;
        if (!wardsByProvince.has(Number(e.parent))) wardsByProvince.set(Number(e.parent), new Map());
        const m = wardsByProvince.get(Number(e.parent));
        const k = normName(e.name);
        if (!m.has(k)) m.set(k, []);
        m.get(k).push(e);
    }

    const resolved = new Map();
    const unresolved = [];
    let idMatch = 0;
    for (let i = 0; i < records.length; i++) {
        const r = records[i];
        const p = provinces.get(normName(r.province));
        if (!p) {
            unresolved.push({ rec: r, reason: `không thấy tỉnh "${r.province}" trong res_address_entity` });
            continue;
        }
        const hits = (wardsByProvince.get(Number(p.id)) || new Map()).get(normName(r.ward)) || [];
        if (hits.length === 0) {
            unresolved.push({ rec: r, reason: `không thấy "${r.ward}" trong ${r.province}` });
            continue;
        }
        if (hits.length > 1) {
            unresolved.push({ rec: r, reason: `"${r.ward}" bị trùng ${hits.length} bản ghi trong ${r.province}` });
            continue;
        }
        const w = hits[0];
        if (Number(w.id) === Number(r.ward_id) && Number(p.id) === Number(r.province_id)) idMatch++;
        resolved.set(i, {
            province: p.name, province_id: Number(p.id),
            ward: w.name, ward_id: Number(w.id),
        });
    }
    return { resolved, unresolved, idMatch, total: records.length };
}

async function runImport(db, opts) {
    const raw = JSON.parse(fs.readFileSync(opts.data, 'utf8'));
    const records = opts.limit > 0 ? raw.slice(0, opts.limit) : raw;
    const nCustomers = records.reduce((s, r) => s + r.customers.length, 0);
    console.log(`Dữ liệu   : ${opts.data}`);
    console.log(`Bản ghi   : ${records.length} địa chỉ / ${nCustomers} khách hàng`);
    console.log(`Chế độ    : ${opts.apply ? 'APPLY (ghi thật)' : 'DRY-RUN (không ghi)'}${opts.overwrite ? ' + GHI ĐÈ địa chỉ cũ' : ''}`);

    console.log('\nPhân giải tỉnh/xã theo tên trên res_address_entity của DB này...');
    const { resolved, unresolved, idMatch } = await resolveEntities(db, records);
    console.log(`  Phân giải được : ${resolved.size}/${records.length}`);
    console.log(`  Trùng id với file: ${idMatch}/${resolved.size}` +
        (idMatch === resolved.size ? ' (khớp hoàn toàn)' : ' — dùng id của DB này, KHÔNG dùng id trong file'));
    if (unresolved.length) {
        console.log(`\n  ${unresolved.length} địa chỉ KHÔNG phân giải được -> bỏ qua, nhập tay sau:`);
        unresolved.slice(0, 15).forEach((u) => console.log(`    ${u.rec.line1} | ${u.reason}`));
        if (unresolved.length > 15) console.log(`    ... còn ${unresolved.length - 15} địa chỉ nữa`);
    }
    if (resolved.size === 0) {
        throw new Error('Không phân giải được địa chỉ nào — kiểm tra lại res_address_entity của DB đích.');
    }

    const logFile = opts.log || path.join(LOG_DIR, `import-address-${stamp()}.jsonl`);
    const log = new ActionLog(logFile, opts.apply);
    log.write({
        type: 'header', data_file: opts.data, apply: opts.apply, overwrite: opts.overwrite,
        database: config.database.pg.database, host: config.database.pg.host,
        records: records.length, customers: nCustomers, resolved: resolved.size, unresolved: unresolved.length,
    });

    const Address = db.getModel('res.address', SYS);
    const Customer = db.getModel('wh.customer', SYS);
    const st = { addrNew: 0, addrFound: 0, addrSkipped: unresolved.length, custNew: 0, custLinked: 0, custSkipped: 0, custAlready: 0, errors: 0 };
    const skipped = [];

    for (let i = 0; i < records.length; i++) {
        const rec = records[i];
        const geo = resolved.get(i);
        if (!geo) continue; // không phân giải được -> nhập tay sau

        let address = await Address.first([['ward_id', '=', geo.ward_id], ['line1', 'IEQ', rec.line1]]);
        if (address) {
            st.addrFound++;
        } else if (opts.apply) {
            const payload = {
                country: rec.country || 'vnm',
                province: geo.province, province_id: geo.province_id,
                district: '', district_id: 1,   // VN bỏ cấp huyện từ 1.7.2025
                ward: geo.ward, ward_id: geo.ward_id,
                line1: rec.line1, line2: rec.line2 || '',
            };
            const w = await Address.write(payload);
            address = await Address.findById(w.id);
            st.addrNew++;
            log.write({ action: 'address.create', address_id: address.id, ward_id: geo.ward_id, line1: rec.line1 });
        } else {
            st.addrNew++;
            address = { id: null };
        }

        for (const c of rec.customers) {
            try {
                const cust = await Customer.first([['code', '=', c.code]]);

                if (!cust) {
                    if (opts.apply) {
                        const w = await Customer.write({
                            code: c.code, name: c.name,
                            contact_number: c.contact_number || null,
                            address_raw: c.address_raw, address: address.id,
                        });
                        log.write({
                            action: 'customer.create', customer_id: w.id, code: c.code,
                            name: c.name, address_id: address.id,
                        });
                    }
                    st.custNew++;
                    continue;
                }

                // Đã trỏ đúng địa chỉ này rồi -> không phải xung đột, chỉ là chạy lại.
                // Phải xét TRƯỚC nhánh bỏ qua, nếu không lần chạy lại sẽ báo nhầm
                // là 8 khách "đã có địa chỉ" cần --overwrite.
                if (cust.address && address.id && String(cust.address) === String(address.id)) {
                    st.custAlready++;
                    continue;
                }
                if (cust.address && !opts.overwrite) {
                    st.custSkipped++;
                    skipped.push({ code: c.code, name: cust.name, address: cust.address });
                    log.write({
                        action: 'customer.skip', customer_id: cust.id, code: c.code,
                        reason: 'đã có địa chỉ khác', current_address: cust.address, proposed_address: address.id,
                    });
                    continue;
                }

                const before = { address: cust.address || null, address_raw: cust.address_raw || null };
                const after = { address: address.id, address_raw: cust.address_raw || c.address_raw };
                if (opts.apply) {
                    await Customer.write({ id: cust.id, address: after.address, address_raw: after.address_raw });
                }
                st.custLinked++;
                log.write({
                    action: 'customer.link', customer_id: cust.id, code: c.code,
                    name: cust.name, before, after,
                });
            } catch (e) {
                st.errors++;
                console.error(`  LỖI khách ${c.code} (${c.name}): ${e.message}`);
                log.write({ action: 'error', code: c.code, message: e.message });
            }
        }
    }

    console.log('\n=== Tổng kết ===');
    console.log(`Địa chỉ   : tạo mới ${st.addrNew}, dùng lại ${st.addrFound}, bỏ qua ${st.addrSkipped} (không phân giải được)`);
    console.log(`Khách hàng: tạo mới ${st.custNew}, gắn địa chỉ ${st.custLinked}, đã đúng sẵn ${st.custAlready}, bỏ qua ${st.custSkipped}`);
    if (st.errors) console.log(`Lỗi       : ${st.errors} (xem log)`);
    if (skipped.length) {
        console.log(`\n${skipped.length} khách đã có địa chỉ nên bỏ qua (dùng --overwrite để ghi đè):`);
        skipped.slice(0, 15).forEach((s) => console.log(`  ${s.code} — ${s.name} (address=${s.address})`));
        if (skipped.length > 15) console.log(`  ... còn ${skipped.length - 15} khách nữa`);
    }
    if (opts.apply) {
        console.log(`\nLog: ${logFile}  (${log.count} dòng)`);
        console.log(`Hoàn tác: node scripts/import_customer_address.js --rollback ${logFile} --apply`);
    } else {
        console.log('\nDRY-RUN — chưa ghi gì. Thêm --apply để chạy thật.');
    }
}

/**
 * Trả wh_customer.address / address_raw về đúng giá trị trước khi gắn.
 *
 * Phải dùng UPDATE tham số hoá thay vì Model.write(): base.validate() XOÁ mọi
 * field có giá trị null khỏi payload, còn wh.customer.write() lại quy '' về null
 * (vì '' == 0) — nên không đường nào gán lại được NULL qua model. Rollback mà
 * không trả được về NULL thì coi như không rollback.
 */
async function restoreCustomer(Customer, id, before) {
    await Customer.pool.query({
        text: 'UPDATE wh_customer SET address=$1, address_raw=$2, updated_at=now() WHERE id=$3',
        values: [before.address === undefined ? null : before.address,
                 before.address_raw === undefined ? null : before.address_raw,
                 id],
    });
}

async function runRollback(db, opts) {
    const lines = fs.readFileSync(opts.rollback, 'utf8').split('\n').filter((l) => l.trim());
    const entries = lines.map((l) => JSON.parse(l));
    const header = entries.find((e) => e.type === 'header');
    const actions = entries.filter((e) => e.action);

    console.log(`Log       : ${opts.rollback}`);
    if (header) console.log(`Chạy lúc  : ${header.ts} trên DB ${header.database}@${header.host}`);
    console.log(`Chế độ    : ${opts.apply ? 'APPLY (ghi thật)' : 'DRY-RUN (không ghi)'}`);

    if (header && header.database !== config.database.pg.database) {
        throw new Error(`Log thuộc DB "${header.database}" nhưng config hiện tại là "${config.database.pg.database}". Dừng.`);
    }

    const Address = db.getModel('res.address', SYS);
    const Customer = db.getModel('wh.customer', SYS);
    const st = { unlinked: 0, custRemoved: 0, addrRemoved: 0, addrKept: 0, skipped: 0, errors: 0 };
    // Khách đã được gỡ liên kết / xoá trong lượt hoàn tác này. Ở chế độ dry-run DB
    // chưa đổi, nếu không trừ ra thì preview luôn báo "còn khách đang dùng" và
    // không khớp với những gì --apply thực sự làm.
    const handled = new Set();

    // Đảo ngược thứ tự: gỡ liên kết trước, rồi xoá khách, cuối cùng mới xoá địa chỉ.
    for (const e of actions.slice().reverse()) {
        try {
            if (e.action === 'customer.link') {
                const cur = await Customer.first([['id', '=', e.customer_id]]);
                if (!cur) {
                    console.log(`  BỎ QUA ${e.code}: khách id=${e.customer_id} không còn`);
                    st.skipped++;
                    continue;
                }
                if (String(cur.address || '') !== String(e.after.address || '')) {
                    console.log(`  BỎ QUA ${e.code}: address hiện tại = ${cur.address}, ` +
                        `không phải ${e.after.address} do script này đặt — đã có người sửa sau đó`);
                    st.skipped++;
                    continue;
                }
                console.log(`  khôi phục ${e.code}: address ${e.after.address} -> ${e.before.address}`);
                if (opts.apply) await restoreCustomer(Customer, e.customer_id, e.before);
                handled.add(Number(e.customer_id));
                st.unlinked++;
            } else if (e.action === 'customer.create') {
                const cur = await Customer.first([['id', '=', e.customer_id]]);
                if (!cur) {
                    console.log(`  BỎ QUA ${e.code}: khách id=${e.customer_id} đã xoá rồi`);
                    handled.add(Number(e.customer_id));
                    st.skipped++;
                    continue;
                }
                console.log(`  xoá khách đã tạo ${e.code} (id=${e.customer_id})`);
                // Xoá luôn cả bản ghi -> FK sang địa chỉ tự hết, không cần gỡ trước.
                // Log đảo ngược đảm bảo khách bị xoá trước khi xoá địa chỉ.
                if (opts.apply) await Customer.remove([['id', '=', e.customer_id]], {});
                handled.add(Number(e.customer_id));
                st.custRemoved++;
            } else if (e.action === 'address.create') {
                const cur = await Address.first([['id', '=', e.address_id]]);
                if (!cur) {
                    console.log(`  BỎ QUA địa chỉ ${e.address_id}: đã xoá rồi`);
                    st.skipped++;
                    continue;
                }
                const users = await Customer.search([['address', '=', e.address_id]], { limit: 10000 });
                const remaining = users.filter((u) => !handled.has(Number(u.id)));
                if (remaining.length > 0) {
                    console.log(`  GIỮ địa chỉ ${e.address_id} — còn ${remaining.length} khách đang dùng ` +
                        `(${remaining.slice(0, 3).map((u) => u.code).join(', ')}${remaining.length > 3 ? '...' : ''})`);
                    st.addrKept++;
                } else {
                    console.log(`  xoá địa chỉ đã tạo ${e.address_id} (${e.line1})`);
                    if (opts.apply) await Address.remove([['id', '=', e.address_id]], {});
                    st.addrRemoved++;
                }
            }
        } catch (err) {
            st.errors++;
            console.error(`  LỖI hoàn tác ${e.action} ${e.code || e.address_id}: ${err.message}`);
        }
    }

    console.log('\n=== Tổng kết hoàn tác ===');
    console.log(`Khôi phục địa chỉ cũ: ${st.unlinked}`);
    console.log(`Xoá khách đã tạo    : ${st.custRemoved}`);
    console.log(`Xoá địa chỉ đã tạo  : ${st.addrRemoved} (giữ lại ${st.addrKept} vì còn khách dùng)`);
    if (st.skipped) console.log(`Bỏ qua              : ${st.skipped} (đã hoàn tác trước đó hoặc bị sửa sau đó)`);
    if (st.errors) console.log(`Lỗi                 : ${st.errors}`);
    if (!opts.apply) console.log('\nDRY-RUN — chưa ghi gì. Thêm --apply để hoàn tác thật.');
}

async function main() {
    const opts = parseArgs(process.argv);
    if (opts.help) {
        console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
        process.exit(0);
    }
    if (!opts.rollback && !fs.existsSync(opts.data)) {
        throw new Error(`Không thấy file dữ liệu: ${opts.data}`);
    }
    if (opts.rollback && !fs.existsSync(opts.rollback)) {
        throw new Error(`Không thấy file log: ${opts.rollback}`);
    }

    const { db } = await bootstrap('import-address');
    console.log(`DB        : ${config.database.pg.database}@${config.database.pg.host}\n`);
    if (opts.rollback) await runRollback(db, opts);
    else await runImport(db, opts);
    process.exit(0);
}

main().catch((e) => {
    console.error('Fatal:', e.message);
    if (process.env.DEBUG) console.error(e.stack);
    process.exit(1);
});
