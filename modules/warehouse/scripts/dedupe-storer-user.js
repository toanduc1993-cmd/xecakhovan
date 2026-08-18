/**
 * Dọn dòng gán TRÙNG (storer, party) trong wh_storer_user.
 *
 * Bối cảnh — BUG PROD "Cannot find pu.order with id N" khi lưu đơn mua (chỉ một số user):
 * wh_storer_user chỉ là bảng map (chủ hàng ↔ party), nhưng chưa bao giờ có UNIQUE nên
 * thao tác gán 2 lần tạo ra 2 dòng y hệt. Mọi truy vấn JOIN sang bảng này để lọc phạm vi
 * chủ hàng vì thế nhân đôi kết quả: 1 đơn mua trả về 2 bản ghi cùng id → base.findById
 * (yêu cầu đúng 1 bản ghi) ném "Cannot find" dù đơn tồn tại và user CÓ quyền. Xem/đọc đơn
 * vẫn chạy (lấy phần tử đầu), nên lỗi chỉ lộ ra lúc pu.order.write() → findById(data.id).
 *
 * Sửa tại NGUỒN gồm 3 phần, script này là phần dọn dữ liệu cũ:
 *   1. wh.storer.user.write() chặn gán trùng ngay từ đầu (đã có).
 *   2. Script này xoá dòng trùng còn tồn đọng.
 *   3. Migration 1788000000001 thêm UNIQUE INDEX (storer, party) — CHẠY SAU script này,
 *      nếu còn dòng trùng migration sẽ fail.
 *
 * AN TOÀN:
 *  - Mặc định DRY-RUN (chỉ liệt kê, KHÔNG xoá). Chạy thật cần --apply.
 *  - GIỮ dòng id NHỎ NHẤT của mỗi cặp (storer, party) — dòng gán đầu tiên. Các dòng còn lại
 *    là bản sao y hệt (bảng chỉ có storer + party), xoá KHÔNG làm mất quyền của ai.
 *  - Không có FK nào trỏ tới wh_storer_user.id → xoá không kéo theo dữ liệu khác.
 *  - Idempotent: chạy lần 2 tìm thấy 0 dòng.
 *
 * CHẠY:
 *   node modules/warehouse/scripts/dedupe-storer-user.js            # xem trước
 *   node modules/warehouse/scripts/dedupe-storer-user.js --apply    # xoá thật
 *   (hoặc qua sys.schedule, ô `task`: warehouse/scripts/dedupe-storer-user --apply)
 */
const yargs = require('yargs');

/** Các dòng sẽ bị xoá: mọi bản sao ngoài dòng id nhỏ nhất của cặp (storer, party). */
const SQL_DUPLICATES = `
    SELECT u.id, u.storer, u.party, s.name AS storer_name
    FROM wh_storer_user u
    LEFT JOIN wh_storer s ON s.id = u.storer
    WHERE u.id > (SELECT MIN(k.id) FROM wh_storer_user k
                  WHERE k.storer = u.storer AND k.party = u.party)
    ORDER BY u.storer, u.party, u.id`;

const SQL_DELETE = `
    DELETE FROM wh_storer_user u
    WHERE u.id > (SELECT MIN(k.id) FROM wh_storer_user k
                  WHERE k.storer = u.storer AND k.party = u.party)`;

async function dedupe(db, { apply = false } = {}) {
    const pool = db.pool;
    const report = {
        mode: apply ? 'APPLY' : 'DRY-RUN',
        duplicates: 0,
        deleted: 0,
        samples: [],
    };

    const dups = await pool.query(SQL_DUPLICATES);
    report.duplicates = dups.rowCount;
    report.samples = dups.rows.slice(0, 50).map((r) => ({
        id: r.id, storer: r.storer, storer_name: r.storer_name, party: r.party,
    }));

    if (apply && dups.rowCount > 0) {
        const r = await pool.query(SQL_DELETE);
        report.deleted = r.rowCount;
    }
    return report;
}

function execute(context) {
    const args = yargs(context.args || []).argv;
    const apply = args.apply === true;
    return dedupe(context.db, { apply })
        .then((report) => {
            context.db.log('system', `Dọn gán trùng chủ hàng (${report.mode})`,
                'warehouse.dedupe-storer-user', report);
            console.log('[dedupe-storer-user]', JSON.stringify(report, null, 2));
            if (!apply) {
                console.log('[dedupe-storer-user] DRY-RUN — KHÔNG xoá. Thêm --apply sau khi đã duyệt danh sách.');
            }
            return report;
        })
        .catch((err) => {
            console.error('[dedupe-storer-user] FAILED:', err.message);
            throw err;
        });
}

/** Chạy trực tiếp từ dòng lệnh — script dùng SQL thuần nên không phải nạp models/modules. */
async function main() {
    const apply = process.argv.includes('--apply');
    const config = require('../../../config');
    const core = require('template-core');
    const DB = require('template-core/db');
    const logger = require('template-core/services/logger');

    const app = { config };
    app.getContext = () => undefined;
    app.attachContext = (_c, next) => next();
    process.env.NODE_ENV = config.env;
    core.current_app = app;
    app.log = logger;
    app.config.log.path = 'console';
    app.log.init(app.config.log);
    app.logger = app.log.getLogger('dedupe-storer-user');

    const db = new DB(app);
    await db.connect(app.config.database);

    const report = await dedupe(db, { apply });
    console.log('[dedupe-storer-user]', JSON.stringify(report, null, 2));
    if (!apply) {
        console.log(`\n${report.duplicates} dòng gán trùng sẽ bị xoá.`);
        console.log('DRY-RUN — KHÔNG xoá. Chạy lại với --apply sau khi đã duyệt danh sách, rồi mới `npm run migrate`.');
    }
    process.exit(0);
}

if (require.main === module) {
    main().catch((e) => { console.error('[dedupe-storer-user] Fatal:', e.message); process.exit(1); });
}

module.exports = { execute, dedupe, SQL_DUPLICATES, SQL_DELETE };
