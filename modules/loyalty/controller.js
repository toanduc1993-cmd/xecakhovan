const path = require('path');
const fs = require('fs');
const moment = require('moment');
const p = require('./auth');

const memberReport = require('./lib/member_report');

const ADJUSTMENT_MODEL = 'loyalty.point.adjustment';
const MEMBER_POINTS_MODEL = 'loyalty.member.points';

/**
 * Trần số dòng cho 1 lần xuất. Toàn bộ kết quả được giữ trong RAM rồi đẩy sang
 * excel-worker, nên phải chặn trước thay vì để process chết giữa chừng.
 */
const EXPORT_MEMBERS_MAX_ROWS = 50000;

/**
 * Các cột xuất Excel — bám đúng thứ tự cột đang hiển thị ở views/members/list.pug.
 * Cột "Khách hàng" trên màn ghép mã + tên trong một ô; ra Excel tách đôi để lọc/vlookup được.
 * Cột "Loại điểm xét hạng" trên màn nằm ở tooltip của số điểm xét hạng.
 */
const MEMBER_EXPORT_COLUMNS = [
    { col: 'customer_code',        label: 'Mã KH' },
    { col: 'customer_name',        label: 'Tên KH' },
    { col: 'owner_name',           label: 'Chủ hàng' },
    { col: 'point_type_name',      label: 'Loại điểm' },
    { col: 'tier_name',            label: 'Hạng' },
    { col: 'rank_ytd_earned',      label: 'Điểm xét hạng (năm nay)' },
    { col: 'rank_point_type_name', label: 'Loại điểm xét hạng' },
    { col: 'joined_at',            label: 'Tham gia' },
    { col: 'lifetime_earned',      label: 'Tổng tích lũy' },
    { col: 'lifetime_spent',       label: 'Đã tiêu' },
    { col: 'balance',              label: 'Số dư' },
    { col: 'available',            label: 'Khả dụng' },
    { col: 'last_earn_at',         label: 'Lần tích gần nhất' },
];

function render(opts) {
    return function (req, res, next) {
        try {
            req.required(...opts.auth);
            const view = opts.folder === '.' ? opts.file : `${opts.folder}/${opts.file}`;
            res.render(`loyalty:${view}`, Object.assign({}, req.params, {
                is_manager: req.allowTo(p.MANAGE),
            }));
        } catch (error) {
            next(error);
        }
    };
}

function startpage(req, res, next) {
    try {
        req.required(p.VIEW);
        res.render('loyalty:programs/list');
    } catch (error) {
        next(error);
    }
}

function generic(req, res, next) {
    try {
        const folder = req.params.folder;
        const fname = req.params.file;
        if (!/^[a-zA-Z0-9_-]+$/.test(folder) || !/^[a-zA-Z0-9_-]+$/.test(fname)) {
            const e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        req.required('loyalty_manage', `loyalty_${folder}`);
        const file = path.join(__dirname, 'views', folder, fname + '.pug');
        if (!fs.existsSync(file)) {
            const e = new Error('Not Found');
            e.code = 404;
            throw e;
        }
        res.render(`loyalty:${folder}/${fname}`, {
            can_adjust: req.allowTo(p.ADJUST),
            is_manager: req.allowTo(p.MANAGE),
        });
    } catch (error) {
        next(error);
    }
}

/**
 * POST /admin/loyalty/members/export — xuất danh sách thành viên loyalty ra .xlsx.
 *
 * Xuất theo `domains` đang lọc trên màn (KHÔNG phải chỉ trang đang xem) và đúng bộ cột
 * đang hiển thị. Không dùng endpoint export chung (common-model-export) vì endpoint đó
 * đẩy nguyên tên cột kỹ thuật + số NUMERIC dạng chuỗi ra file — ở đây cần nhãn tiếng Việt
 * và ô số thật để Excel tính tổng được.
 *
 * Giới hạn chủ hàng: model.search() của loyalty.member.points tự chèn `owner IN (chủ hàng
 * của tôi)` khi user không có quyền ALL_STORER — nên bắt buộc lấy model kèm {user: req.user}.
 *
 * Body: { domains: [...], options: { orderBy } }
 */
async function exportMembers(req, res) {
    try {
        req.required(p.MEMBER_VIEW, p.MANAGE);
        const body = req.body || {};
        const domains = Array.isArray(body.domains) ? body.domains : [];
        const Model = req.db.getModel(MEMBER_POINTS_MODEL, { user: req.user });

        // Chỉ nhận orderBy dạng "<field> ASC|DESC" và field phải có thật trong model —
        // options còn lại (limit/offset/joins...) bỏ hết để client không tự nới phạm vi đọc.
        const opts = {};
        if (typeof body.options === 'object' && body.options && typeof body.options.orderBy === 'string') {
            const [field, dir] = body.options.orderBy.trim().split(/\s+/);
            if (field && Model.fields[field]) {
                opts.orderBy = `${field} ${String(dir || 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC'}`;
            }
        }
        if (!opts.orderBy) {
            opts.orderBy = 'lifetime_earned DESC';
        }
        opts.limit = EXPORT_MEMBERS_MAX_ROWS + 1;

        const items = await Model.search(domains, opts);
        if (items.length > EXPORT_MEMBERS_MAX_ROWS) {
            const e = new Error(`Số dòng vượt giới hạn ${EXPORT_MEMBERS_MAX_ROWS}. Hãy lọc bớt rồi xuất lại.`);
            e.code = 400;
            throw e;
        }
        const rows = items.map(formatMemberRow);

        const Print = req.db.getModel('res.printable', { user: req.user });
        // filename bị nối vào Content-disposition -> chỉ ASCII (ký tự có dấu làm Node ném
        // ERR_INVALID_CHAR). Tên người dùng nhìn thấy do client tự đặt khi lưu blob.
        const filename = `loyalty-members-${moment().unix()}`;
        res.setHeader('x-filename', encodeURIComponent(`${filename}.xlsx`));
        Print.print_table_to_res(res, { columns: MEMBER_EXPORT_COLUMNS }, rows, {
            format: 'excel',
            filename,
        });
    } catch (error) {
        // Client gọi bằng XHR responseType=blob: trả JSON để đọc được message
        // (error handler toàn cục render trang HTML -> blob không parse ra lý do nào).
        req.core.logger.error({ err: error.message }, 'loyalty export members error');
        // error.code của lỗi pg là chuỗi ('42P01'...) -> chỉ nhận status HTTP hợp lệ.
        const code = error.status || error.code;
        const status = (typeof code === 'number' && code >= 400 && code <= 599) ? code : 500;
        res.status(status).json({ message: error.message });
    }
}

/** Chuẩn hóa 1 dòng cho Excel: số ra số (để tính tổng), ngày ra DD/MM/YYYY như trên màn. */
function formatMemberRow(item) {
    const num = (v) => {
        if (v === null || v === undefined || v === '') return 0;
        const n = Number(v);
        return Number.isFinite(n) ? n : 0;
    };
    const day = (v) => (v ? moment(v).format('DD/MM/YYYY') : '');
    return {
        customer_code: item.customer_code || '',
        customer_name: item.customer_name || '',
        owner_name: item.owner_name || '',
        point_type_name: item.point_type_name || '',
        tier_name: item.tier_name || '',
        // Màn hiện "—" khi loại điểm này chưa ghép loại xét hạng; ra Excel để trống
        // thay vì số 0 — 0 điểm và "chưa cấu hình" là hai chuyện khác nhau.
        rank_ytd_earned: item.rank_point_type ? num(item.rank_ytd_earned) : '',
        rank_point_type_name: item.rank_point_type_name || '',
        joined_at: day(item.joined_at),
        lifetime_earned: num(item.lifetime_earned),
        lifetime_spent: num(item.lifetime_spent),
        balance: num(item.balance),
        available: num(item.available),
        last_earn_at: day(item.last_earn_at),
    };
}

/**
 * Chặn xem chủ hàng ngoài phạm vi: cùng quy tắc mà loyalty.member.points.search() đang áp
 * (quyền loyalty_all_storer, ngược lại giới hạn theo wh.storer.user của party đăng nhập).
 * Báo cáo nhận owner từ body nên phải kiểm tại đây — không có model nào chèn hộ.
 */
async function assertOwnerAccess(req, owner) {
    if (req.allowTo(p.ALL_STORER)) return;
    const SU = req.db.getModel('wh.storer.user', { user: req.user });
    const mine = await SU.search([['party', '=', req.user.party_id], ['storer', '=', owner]]);
    if (!mine.length) {
        const e = new Error('Không có quyền xem chủ hàng này');
        e.status = 403;
        throw e;
    }
}

/** Tham số báo cáo lấy từ body — dùng chung cho xem trên màn và xuất Excel. */
function reportParams(body) {
    return {
        owner: parseInt(body.owner, 10),
        point_type: parseInt(body.point_type, 10),
        from: body.from,
        to: body.to,
        min_days: body.min_days,
        min_points: body.min_points,
    };
}

/** POST /admin/loyalty/members/report/data — số liệu cho màn Báo cáo điểm tích lũy. */
async function membersReportData(req, res) {
    try {
        req.required(p.MEMBER_VIEW, p.MANAGE);
        const args = reportParams(req.body || {});
        await assertOwnerAccess(req, args.owner);
        const result = await memberReport.build(req.db, args);
        res.json({ ok: true, result });
    } catch (error) {
        req.core.logger.error({ err: error.message }, 'loyalty member report error');
        res.json({ ok: false, message: error.message });
    }
}

/**
 * POST /admin/loyalty/members/report/export — xuất báo cáo ra .xlsx.
 *
 * Tính lại từ đầu thay vì nhận rows của client: file phải là số của server, và bảng trên
 * màn có phân trang nên client không cầm đủ dòng.
 */
async function membersReportExport(req, res) {
    try {
        req.required(p.MEMBER_VIEW, p.MANAGE);
        const args = reportParams(req.body || {});
        await assertOwnerAccess(req, args.owner);
        const { rows, totals, meta } = await memberReport.build(req.db, args);

        const Print = req.db.getModel('res.printable', { user: req.user });
        const filename = `loyalty-diem-tich-luy-${meta.from}-${meta.to}`.replace(/[^A-Za-z0-9._-]+/g, '-');
        res.setHeader('x-filename', encodeURIComponent(`${filename}.xlsx`));
        Print.print_table_to_res(res, { columns: reportColumns(meta) }, reportRows(rows, totals, meta), {
            format: 'excel',
            filename,
        });
    } catch (error) {
        req.core.logger.error({ err: error.message }, 'loyalty member report export error');
        const code = error.status || error.code;
        const status = (typeof code === 'number' && code >= 400 && code <= 599) ? code : 500;
        res.status(status).json({ message: error.message });
    }
}

/** DD/MM/YYYY cho ô ngày; chuỗi rỗng khi chưa có (khách chưa mua bao giờ). */
function dmy(v) {
    return v ? moment(v).format('DD/MM/YYYY') : '';
}

/**
 * Cột Excel của báo cáo. Nhãn các cột điểm mang MỐC NGÀY thật (như mẫu: "…đến 31/07/2026")
 * — kỳ đổi thì nhãn đổi theo, người đọc file rời không phải đoán kỳ nào.
 */
function reportColumns(meta) {
    const before = dmy(meta.before_date);
    const to = dmy(meta.to);
    return [
        { col: 'index',            label: 'STT' },
        { col: 'customer_code',    label: 'Mã KH' },
        { col: 'customer_name',    label: 'Tên KH' },
        { col: 'phone',            label: 'SĐT' },
        { col: 'available_before', label: `Điểm tích lũy khả dụng đến ${before}` },
        { col: 'rank_before',      label: `Điểm tích lũy xét hạng đến ${before}` },
        { col: 'year_before',      label: `Điểm tích lũy năm đến ${before}` },
        { col: 'earned_in',        label: `Điểm tích lũy trong kỳ ${dmy(meta.from)} - ${to}` },
        { col: 'spent_in',         label: `Điểm đã tiêu trong kỳ ${dmy(meta.from)} - ${to}` },
        { col: 'available_after',  label: `Điểm tích lũy khả dụng đến ${to}` },
        { col: 'rank_after',       label: `Điểm tích lũy xét hạng đến ${to}` },
        { col: 'year_after',       label: `Điểm tích lũy năm đến ${to}` },
        { col: 'first_order_at',   label: 'Ngày mua đầu tiên' },
        { col: 'last_order_at',    label: `Ngày mua cuối (đến hết ${to})` },
        { col: 'days_active',      label: `Thời gian kích hoạt TV (ngày, đến hết ${to})` },
        { col: 'days_idle',        label: `Số ngày khách chưa quay lại (đến hết ${to})` },
        { col: 'group_name',       label: 'Nhóm KH' },
        { col: 'tier_name',        label: 'Hạng thành viên' },
        { col: 'eligible',         label: `Thành viên đủ ĐK tiêu điểm >${meta.min_days} ngày và >${meta.min_points} điểm` },
    ];
}

/** Dòng tổng đứng ngay dưới header như mẫu, rồi tới từng khách. */
function reportRows(rows, totals, meta) {
    const total_row = { index: '', customer_code: 'TỔNG CỘNG', customer_name: '', phone: '' };
    for (const f of memberReport.TOTAL_FIELDS) {
        total_row[f] = totals[f];
    }
    total_row.first_order_at = '';
    total_row.last_order_at = `Tính đến hết ${dmy(meta.to)}`;
    total_row.days_active = '';
    total_row.days_idle = '';
    total_row.group_name = '';
    total_row.tier_name = '';
    total_row.eligible = '';
    return [total_row].concat(rows.map((r) => {
        const out = { index: r.index, customer_code: r.customer_code, customer_name: r.customer_name, phone: r.phone };
        for (const f of memberReport.TOTAL_FIELDS) {
            out[f] = r[f];
        }
        out.first_order_at = dmy(r.first_order_at);
        out.last_order_at = dmy(r.last_order_at);
        // Chưa mua bao giờ -> để trống, khác hẳn "0 ngày".
        out.days_active = r.days_active === null ? '' : r.days_active;
        out.days_idle = r.days_idle === null ? '' : r.days_idle;
        out.group_name = r.group_name;
        out.tier_name = r.tier_name;
        out.eligible = r.eligible ? 'Đủ đk tiêu điểm' : '';
        return out;
    }));
}

function importView(req, res, next) {
    try {
        req.required(p.ADJUST);
        if (!fs.existsSync('/tmp/multer')) {
            fs.mkdir('/tmp/multer', () => {});
        }
        const Model = req.db.getModel(ADJUSTMENT_MODEL);
        res.render('system:import', {
            model: ADJUSTMENT_MODEL,
            columns: Model.importable_fields(),
        });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    startpage,
    generic,
    importView,
    exportMembers,
    membersReportData,
    membersReportExport,
    render,
};
