/**
 * TÍCH ĐIỂM BÙ cho các đơn hàng ĐÃ QUA — dùng khi chương trình được cài muộn hơn
 * ngày bắt đầu thực tế (VD chương trình chạy từ 15/8 nhưng 17/8 mới cấu hình xong).
 *
 * Chạy lại đúng luồng của worker realtime: cùng engine (điều kiện + phần thưởng),
 * cùng ledger (FEFO, balance_after, recompute hạng), cùng khoá idempotency
 *   event_ref = 'order:<order_id>:<reward_id>'
 * → CHẠY BAO NHIÊU LẦN CŨNG KHÔNG NHÂN ĐÔI ĐIỂM (unique index
 *   idx_loyalty_ptx_program_event_ref chặn ở tầng DB).
 *
 * An toàn:
 *   - Mặc định DRY-RUN. Phải có --apply mới ghi.
 *   - Bắt buộc chỉ định --program → không đụng chương trình khác.
 *   - Chỉ chấm đơn đúng status/payment_status mà chương trình yêu cầu (giống worker).
 *   - Đơn đã được chương trình đó cộng điểm rồi sẽ bị bỏ qua (in "đã có").
 *
 * Dùng:
 *   # 1. xem chương trình nào đang có
 *   node modules/loyalty/scripts/backfill_order_awards.js --list
 *
 *   # 2. thử trước (không ghi gì)
 *   node modules/loyalty/scripts/backfill_order_awards.js --program 12,13 --from 2026-08-15
 *
 *   # 3. chạy thật
 *   node modules/loyalty/scripts/backfill_order_awards.js --program 12,13 --from 2026-08-15 --apply
 *
 * Tuỳ chọn:
 *   --program 12,13     (bắt buộc, trừ khi --list) id chương trình, phân tách bằng dấu phẩy
 *   --from 2026-08-15   ngày bắt đầu (theo created_at của đơn, giờ VN). Mặc định: effective_date
 *                       của chương trình — đúng ý nghĩa "tích bù từ ngày lẽ ra phải chạy".
 *   --to 2026-08-17     ngày kết thúc, tính hết ngày. Mặc định: bây giờ.
 *   --order 101,102     chỉ chấm đúng các đơn này (bỏ qua --from/--to)
 *   --backdate          matures_at/expires_at tính từ NGÀY ĐƠN thay vì hôm nay
 *                       (điểm chín & hết hạn đúng như khi chương trình chạy đúng hạn).
 *                       ⚠ nếu expires_days ngắn, điểm có thể hết hạn ngay → mặc định TẮT.
 *   --limit 500         trần số đơn xử lý (mặc định 5000)
 *   --apply             ghi thật
 */

const path = require('path');
const moment = require('moment');
const config = require('../../../config');
const DB = require('template-core/db');
const Auth = require('template-core/auth');
const logger = require('template-core/services/logger');

const worker = require('../worker');
const { TRIGGERS } = require('../models/const');

const SYSTEM = { user: { username: 'system', admin: true } };
const DEFAULT_LIMIT = 5000;

function parseArgs(argv) {
    const a = { programs: [], orders: [], from: null, to: null, limit: DEFAULT_LIMIT,
                apply: false, list: false, backdate: false };
    for (let i = 0; i < argv.length; i++) {
        const k = argv[i];
        if (k === '--apply') a.apply = true;
        else if (k === '--list') a.list = true;
        else if (k === '--backdate') a.backdate = true;
        else if (k === '--program') a.programs = String(argv[++i]).split(',').map(s => parseInt(s.trim())).filter(Boolean);
        else if (k === '--order') a.orders = String(argv[++i]).split(',').map(s => parseInt(s.trim())).filter(Boolean);
        else if (k === '--from') a.from = String(argv[++i]);
        else if (k === '--to') a.to = String(argv[++i]);
        else if (k === '--limit') a.limit = parseInt(argv[++i]) || DEFAULT_LIMIT;
        else throw new Error('Tham số không hiểu: ' + k);
    }
    return a;
}

async function boot() {
    const app = { config };
    app.auth = new Auth(app, config.security);
    app.log = logger;
    // Mặc định chỉ hiện cảnh báo — log SQL của engine sẽ nhấn chìm báo cáo của script.
    // LOG_LEVEL=info (hoặc debug) để xem engine chấm điều kiện/phần thưởng từng bước.
    app.log.init({ ...config.log, level: process.env.LOG_LEVEL || 'warn' });
    app.logger = app.log.getLogger('loyalty-backfill');

    const db = new DB(app);
    await db.connect(config.database);
    app.db = db;

    // Đăng ký toàn bộ model của các module đang bật (engine cần wh.customer, sale.order, ...).
    for (const name of config.modules) {
        const dir = path.join(__dirname, '..', '..', name);
        let mod;
        try {
            mod = require(dir);
        } catch (e) {
            app.logger.warn({ module: name, err: e.message }, 'bỏ qua module không nạp được');
            continue;
        }
        if (!mod.models) continue;
        for (const file of mod.models) {
            db.register(file, require(path.join(dir, 'models', file)));
        }
    }
    return { app, db };
}

async function listPrograms(db) {
    const Program = db.getModel('loyalty.program', SYSTEM);
    const rows = await Program._search([
        ['deleted_at', '=', 'NULL'],
        ['trigger', '=', TRIGGERS.ORDER_CREATED],
    ], { orderBy: ['id', 'asc'] });
    console.log('id\tactive\towner\thiệu lực từ\t\thết hạn\t\t\ttên');
    for (const p of rows) {
        console.log([
            p.id, p.active ? 'x' : '-', p.owner,
            p.effective_date ? moment(p.effective_date).format('YYYY-MM-DD') : '—',
            p.expires_date ? moment(p.expires_date).format('YYYY-MM-DD') : '—',
            p.name,
        ].join('\t'));
    }
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const { db } = await boot();

    if (args.list) return listPrograms(db);
    if (!args.programs.length) {
        throw new Error('Thiếu --program. Chạy --list để xem danh sách chương trình.');
    }

    const Program = db.getModel('loyalty.program', SYSTEM);
    const Order = db.getModel('sale.order', SYSTEM);
    const OrderLine = db.getModel('sale.order.line', SYSTEM);

    const defaults = {
        status:       await worker.resolve_default_status(db),
        maturityDays: await worker.resolve_maturity_days(db),
        expiresDays:  await worker.resolve_expires_days(db),
    };

    if (!args.apply) console.log('*** DRY-RUN — chưa ghi gì. Thêm --apply để tích điểm thật. ***\n');

    let grandPoints = 0, grandTx = 0, grandOrders = 0;

    for (const pid of args.programs) {
        const program = await Program.findById(pid);
        if (!program) { console.error(`Chương trình ${pid}: KHÔNG TỒN TẠI — bỏ qua`); continue; }
        if (program.deleted_at) { console.error(`Chương trình ${pid}: đã xoá — bỏ qua`); continue; }
        if (program.trigger !== TRIGGERS.ORDER_CREATED) {
            console.error(`Chương trình ${pid}: trigger='${program.trigger}', script này chỉ tích bù cho '${TRIGGERS.ORDER_CREATED}' — bỏ qua`);
            continue;
        }
        if (!program.active) {
            console.error(`Chương trình ${pid}: đang TẮT — bật lên rồi chạy lại, hoặc bỏ qua`);
            continue;
        }

        // Mặc định quét từ đúng ngày chương trình lẽ ra phải chạy.
        const from = args.from
            ? moment(args.from, 'YYYY-MM-DD', true).startOf('day')
            : moment(program.effective_date).startOf('day');
        const to = args.to
            ? moment(args.to, 'YYYY-MM-DD', true).endOf('day')
            : moment();
        if (!from.isValid() || !to.isValid()) throw new Error('--from/--to phải dạng YYYY-MM-DD');

        const cfg = program.trigger_config || {};
        const requiredStatus = (cfg.status != null && cfg.status !== '')
            ? parseInt(cfg.status) : defaults.status;
        const requiredPaymentStatus = (cfg.payment_status != null && cfg.payment_status !== '')
            ? parseInt(cfg.payment_status) : null;

        const domains = args.orders.length
            ? [['id', 'IN', args.orders], ['owner', '=', program.owner]]
            : [
                ['owner', '=', program.owner],
                ['status', '=', requiredStatus],
                ...(requiredPaymentStatus !== null ? [['payment_status', '=', requiredPaymentStatus]] : []),
                ['created_at', '>=', from.toDate()],
                ['created_at', '<=', to.toDate()],
            ];

        const orders = await Order._search(domains, { orderBy: ['id', 'asc'], limit: args.limit });

        console.log(`\n=== Chương trình ${program.id} — ${program.name} ===`);
        console.log(`    chủ hàng ${program.owner} | trạng thái đơn cần có: ${requiredStatus}`
            + (requiredPaymentStatus !== null ? ` | TT thanh toán cần có: ${requiredPaymentStatus}` : '')
            + ` | khoảng: ${from.format('YYYY-MM-DD')} → ${to.format('YYYY-MM-DD')}`
            + ` | ${orders.length} đơn ứng viên`);
        if (orders.length >= args.limit) {
            console.log(`    ⚠ chạm trần --limit ${args.limit} — còn đơn chưa quét, tăng --limit hoặc thu hẹp khoảng ngày.`);
        }

        let pPoints = 0, pTx = 0, pOrders = 0, pAlready = 0, pFailed = 0;
        const skipped = {};

        for (const order of orders) {
            const lines = await OrderLine.search([['order_id', '=', order.id]]);
            try {
                const res = await worker.award_program_for_order(db, {
                    order, lines, program, defaults,
                    base_date: args.backdate ? order.created_at : undefined,
                    dry_run: !args.apply,
                });
                if (res.skipped) skipped[res.skipped] = (skipped[res.skipped] || 0) + 1;
                const fresh = res.awards.filter(a => !a.already);
                if (res.awards.some(a => a.already)) pAlready++;
                if (!fresh.length) continue;

                const pts = fresh.reduce((s, a) => s + Number(a.points), 0);
                pPoints += pts; pTx += fresh.length; pOrders++;
                console.log(`    ${args.apply ? '✓' : '·'} đơn ${order.code} (id ${order.id}, `
                    + `${moment(order.created_at).format('DD/MM')}, KH ${order.customer}): +${pts} điểm`
                    + fresh.map(a => ` [loại ${a.point_type}: ${a.points}]`).join(''));
            } catch (e) {
                pFailed++;
                console.error(`    ✗ đơn ${order.code} (id ${order.id}): ${e.message}`);
            }
        }

        const SKIP_LABEL = {
            status_mismatch:         'sai trạng thái đơn',
            payment_status_mismatch: 'sai trạng thái thanh toán',
            no_award:                'không thoả điều kiện / không ra điểm',
            max_awards_reached:      'đã chạm giới hạn số lần award/thành viên',
        };
        console.log(`    → ${pOrders} đơn được cộng, ${pTx} giao dịch, tổng ${pPoints} điểm`
            + `; ${pAlready} đơn đã có điểm từ trước (bỏ qua)`
            + (pFailed ? `; ${pFailed} đơn LỖI` : ''));
        for (const [k, n] of Object.entries(skipped)) {
            console.log(`      bỏ qua ${n} đơn — ${SKIP_LABEL[k] || k}`);
        }
        grandPoints += pPoints; grandTx += pTx; grandOrders += pOrders;
    }

    console.log(`\nTỔNG: ${grandOrders} đơn, ${grandTx} giao dịch, ${grandPoints} điểm.`);
    console.log(args.apply
        ? 'Đã ghi vào sổ cái. Hạng thành viên đã được tính lại tự động.'
        : 'Dry-run xong — chưa ghi gì. Thêm --apply để tích điểm thật.');
    // Không gọi db.disconnect(): ioredis ném "Connection is closed" bất đồng bộ sau khi
    // đóng — process.exit ở dưới đã dọn sạch kết nối (cùng nếp scripts/fix_data.js).
}

main()
    .then(() => process.exit(0))
    .catch(e => { console.error('FATAL', e); process.exit(1); });
