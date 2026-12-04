const path = require('path');
const core = require('template-core'),
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;
const providers = require('template-core/services/providers');
const tokhai = require('./lib/tokhai');
const px = require('./lib/px');
const billing = require('./lib/billing');
const p = require('./auth');
const worker = require('./worker');
const {KvError} = require('./lib/errors');
const {ValidationError} = require('./lib/validators');
const sm = require('./lib/state-machine');
const {syncRoles, legacyRolesInUse} = require('./lib/roles');
const {runSteps, holdPortUntil} = require('./lib/install-steps');
const contact = require('./lib/contact');
const driverEvents = require('./lib/driver-events');
const shortage = require('./lib/shortage');
const packs = require('./lib/packs');
const receiver = require('./lib/receiver');
const hubInventory = require('./lib/hub-inventory');
// Phông chứng từ phục vụ cho trang in biên bản chênh lệch (views/bbcl.pug) — chỉ các tệp này (YCBS-03 gói A).
const FONT_DIR = path.join(__dirname, 'print-templates', 'fonts');
const FONT_FILES = ['Tinos-Regular.ttf', 'Tinos-Bold.ttf', 'Tinos-Italic.ttf', 'Tinos-BoldItalic.ttf'];

/**
 * Module XECA Kho vận (ADR XK-0001..0005). Nghiệp vụ luồng 20 bước BTCOM → đối tác trung chuyển → VNPOST.
 * Thứ tự model quan trọng: kv.trip trước kv.request (quan hệ trip), kv.request trước line/checkpoint.
 */
const root = {
    id: 'xeca-khovan',
    icon: 'fa fa-truck-loading',
    prefix: '/admin/xeca-khovan',
    name: 'XECA Kho vận',
    permissions: p,
    startpage: 'kv-requests',
    router: core.Router(),
    models: [
        'kv.hub',
        'kv.hub.user',
        'kv.trip',
        'kv.request',
        'kv.request.line',
        'kv.checkpoint',
        'kv.checkpoint.line',
        'kv.outbox',
        'kv.inbox',
        'kv.device',
        'kv.notice',
        // YCBS-01 (SPEC-ycbs01 §3.2)
        'kv.document',
        'kv.document.print',
        'kv.document.file',
        'kv.tariff',
        'kv.charge',
        'kv.statement',
        'kv.statement.feedback',
        'kv.holiday',
        'kv.owner',
        'kv.alert',
        // YCBS-03 đợt 3, Gói F: phiếu "Báo lệch tồn", màn Tồn kho trung chuyển
        'kv.stock.report',
    ],
};

root.install = async function(db){
    const Setting = db.getModel('res.setting');
    const settings = [
        {id: 'xeca-khovan.telegram.ops_group', name: 'Chat ID nhóm Telegram vận hành', description: 'Nhóm nhận tin — gửi qua provider xeca-khovan.telegram.provider', _value: '-'},
        {id: 'xeca-khovan.owner.default', name: 'Mã chủ hàng mặc định', description: 'Khi yêu cầu nguồn không gửi owner_code', _value: 'BTCOM'},
        {id: 'xeca-khovan.lilog.provider', name: 'Service Provider gửi sự kiện về Lilog BTCOM', description: 'ID bản ghi System → Service Providers (class xeca-lilog-btcom)', _value: 'xeca-lilog-btcom'},
        {id: 'xeca-khovan.telegram.provider', name: 'Service Provider Telegram', description: 'ID bản ghi System → Service Providers (class telegram)', _value: 'telegram'},
        {id: 'xeca-khovan.fcm.provider', name: 'Service Provider thông báo app (FCM)', description: 'ID bản ghi System → Service Providers (class xeca-fcm)', _value: 'xeca-fcm'},
        {id: 'xeca-khovan.public_url', name: 'Địa chỉ web XECA Kho vận', description: 'Vd https://khovan.xeca.vn (không có / cuối) — ghép URL ảnh đầy đủ trong sự kiện gửi Lilog', _value: '-'},
        {id: 'xeca-khovan.notify.backup.xeca', name: 'Người dự phòng — tài xế XECA', description: 'Username (cách nhau dấu phẩy) nhận push khi tài xế XECA chưa xem việc sau 15 phút (URD 8.2)', _value: '-'},
        {id: 'xeca-khovan.notify.backup.3pl', name: 'Người dự phòng — tài xế đối tác', description: 'Username (cách nhau dấu phẩy) nhận push khi tài xế đối tác chưa xem việc sau 15 phút (URD 8.2)', _value: '-'},
        // YCBS-01 §12.3, §8.2
        {id: 'xeca-khovan.app.min_version', name: 'Phiên bản app tài xế tối thiểu', description: 'Vd 1.1.0 — app thấp hơn hiện màn hình buộc cập nhật, máy chủ từ chối thao tác', _value: '-'},
        {id: 'xeca-khovan.account.lock_exempt', name: 'Tài khoản không tự khoá', description: 'Username (cách nhau dấu phẩy) không bị khoá sau 60 ngày không đăng nhập — vd tài khoản dịch vụ tích hợp', _value: '-'},
        // YCBS-03 gói A: giá trị giữ chỗ — chặn in phiếu xuất kho, cảnh báo tờ khai, chặn lưu thông tin kho trung chuyển.
        {id: contact.SETTING_INVALID, name: 'Giá trị không hợp lệ trên chứng từ',
            description: 'Phân cách bằng dấu |, không phân biệt hoa thường. Giống thiết lập integ.xeca.invalid_values của Lilog',
            _value: contact.DEFAULT_INVALID.join('|')},
        // YCBS-03 Gói H (bước 4.3, phương án A): báo Lilog khi tài xế XECA nhận việc / bị gỡ ở chặng 1. Bật SAU khi gói integ-xeca nhận được.
        {id: driverEvents.SETTING, name: 'Báo Lilog khi tài xế XECA nhận việc (chặng 1)',
            description: 'true = gửi sự kiện transport_request.driver_accepted / driver_released. Chỉ bật sau khi Lilog đã cài gói integ-xeca nhận được hai sự kiện này (ghi chú phát hành YCBS-03 Gói H)',
            _value: 'false'},
        // YCBS-03 Gói J: báo Lilog khi tài xế XECA báo thiếu ở bước 7. Đặt GIỐNG integ.xeca.pickup_shortage_mode của Lilog.
        {id: shortage.SETTING, name: 'Báo Lilog khi tài xế XECA báo thiếu ở bước 7',
            // Dưới 200 ký tự; giải thích đầy đủ ở HDSD_Admin_XECA_KhoVan.md mục 15.
            description: 'off (mặc định) = không gửi; approve = gửi, thủ kho Lilog duyệt; auto = gửi, Lilog tự nhập lại. ' +
                'Đặt giống integ.xeca.pickup_shortage_mode của Lilog. Chi tiết: Hướng dẫn quản trị, mục 15',
            _value: 'off'},
        // YCBS-03 Gói C: số kiện lấy từ Lilog (lib/packs.js) — hiện số kiện, xác nhận nhanh theo kiện ở b7 / b9, ô số kiện ở b12 / b18.
        {id: packs.SETTING, name: 'Số kiện (lấy từ Lilog) và xác nhận nhanh theo kiện',
            // res_setting.description tối đa 250 ký tự (kiểm thử test_packs.js).
            description: 'true = hiện số kiện Lilog (web, ứng dụng, chứng từ, bảng kê); xác nhận nhanh theo tổng số kiện thực giao ở b7, b9; ' +
                'nhập tổng ở b17; ô số kiện ở b12, b18. false (mặc định) = như trước',
            _value: 'false'},
        // YCBS-03 đợt 3, Gói D (lib/receiver.js): khối người nhận / người giao theo người xem, sự kiện đổi người nhận.
        {id: receiver.SETTING.ENABLED, name: 'Khối người nhận trên ứng dụng và trang web (Gói D)',
            description: 'true = ứng dụng, trang web hiện người nhận / người giao đúng người xem, số điện thoại theo quyền; cảnh báo thiếu người nhận. ' +
                'false (mặc định) = như trước',
            _value: 'false'},
        {id: receiver.SETTING.PARTNER_OPS_PHONE, name: 'Vận hành đối tác thấy số điện thoại người nhận',
            description: 'true = Vận hành đối tác thấy số điện thoại người nhận của đơn qua kho trung chuyển của mình (khi bật khối người nhận); ' +
                'false (mặc định) = ẩn',
            _value: 'false'},
        {id: receiver.SETTING.BLOCK_FROM, name: 'Ngày bắt đầu chặn nhận việc khi thiếu người nhận',
            description: 'YYYY-MM-DD: từ ngày này tài xế XECA không nhận việc được khi đơn chặng 1 thiếu người nhận tại bến. - = chỉ cảnh báo. ' +
                'Lùi ngày thì báo nhóm Telegram XECA',
            _value: '-'},
        // YCBS-03 đợt 3, Gói F (lib/hub-inventory.js): menu đọc thiết lập lúc khởi động.
        {id: hubInventory.SETTING, name: 'Màn Tồn kho trung chuyển (Gói F)',
            description: 'true = menu Tồn kho trung chuyển: tồn hiện tại, nhật ký nhập xuất, nhập – xuất – tồn, đối chiếu và Báo lệch tồn (cần gói 2.2.0). ' +
                'Đổi xong khởi động lại',
            _value: 'false'},
        // YCBS-03 đợt 3, việc nhỏ (mục 19): nút gửi lại sự kiện đã dừng (lib/outbox.js resendDeadNow).
        {id: require('./lib/outbox').RESEND_SETTING, name: 'Nút gửi lại sự kiện đã dừng về Lilog',
            description: 'true = chi tiết yêu cầu hiện sự kiện gửi Lilog đã dừng và nút Gửi lại (người có quyền Quản trị cấu hình XECA). ' +
                'false (mặc định) = không có',
            _value: 'false'},
        {id: receiver.SETTING.BLOCK_FROM_NOTIFIED, name: 'Ngày chặn đã báo (hệ thống tự ghi)',
            description: 'Hệ thống tự ghi ngày chặn nhận việc đã báo nhóm Telegram XECA. Không sửa tay', _value: '-'},
    ];
    // Bước có tên (lib/install-steps.js): lỗi ở bước nào thì dừng, nêu tên bước và lỗi gốc; init() giữ cổng tới khi xong.
    const logger = db.app && db.app.logger;
    return runSteps([
        ['thiết lập', async () => {
            for (const s of settings.concat(tokhai.settingDefs())){
                await Setting.write(Object.assign({category: 'xeca-khovan', module: 'xeca-khovan', datatype: 'string'}, s), {write_only: true});
            }
        }],
        ['mẫu in tờ khai', () => ensureTemplate(db, {category: tokhai.PRINT_CATEGORY, name: 'XECA - Tờ khai gửi hàng hóa (02 liên)',
            description: 'Cấp số và in tại kho tổng ở b7 (Luật Đường bộ 2024 Điều 68)', tpl: require('./print-templates/to-khai')})],
        ['mẫu in phiếu xuất kho', () => ensureTemplate(db, {category: px.PRINT_CATEGORY, name: 'XECA - Phiếu xuất kho (03 liên)',
            description: 'In ở b17 theo mẫu PX của đối tác', tpl: require('./print-templates/phieu-xuat-kho')})],
        ['bảng giá mặc định', () => billing.ensureDefaultTariffs(db.pool)],
        ['quyền vai trò', () => installRoles(db)],
        ['bộ kết nối mặc định', () => installProviders(db)],
    ], logger);
};

async function installRoles(db){
    // Quyền theo bước (ADR XK-0009): chuyển quyền cũ trên mọi role TRƯỚC, rồi tạo/bổ sung role mặc định (SPEC §8b.5) —
    // một giao dịch; kv_manage chỉ chuyển ở lần đầu của mỗi cơ sở dữ liệu; lần đó gỡ quyền thừa của Quản trị / Hỗ trợ.
    const roles = await syncRoles(db.pool);
    for (const r of roles.migrated){
        db.app.logger.info({role: r.name, from: r.from, to: r.to}, 'xeca-khovan: chuyển quyền cũ sang quyền theo bước');
    }
    for (const r of roles.roles.filter(x => x.status !== 'exists')){
        db.app.logger.info({role: r.name, status: r.status}, 'xeca-khovan: role mặc định');
    }
    for (const r of roles.cleaned){
        db.app.logger.warn({role: r.name, removed: r.dropped},
            'xeca-khovan: gỡ quyền thừa do lỗi chuyển kv_manage lặp lại mỗi lần khởi động (chạy một lần)');
    }
    for (const r of await legacyRolesInUse(db.pool)){
        db.app.logger.warn({role: r.name, users: r.users},
            'xeca-khovan: role cũ chỉ có kv_driver không còn thao tác được — chuyển người dùng sang "XECA - Tài xế XECA" hoặc "XECA - Tài xế đối tác"');
    }
}

async function installProviders(db){
    // Bản ghi provider mặc định ở mode 'log' (chưa gửi thật) — đổi sang 'http' + url/token trên UI khi
    // phía Lilog sẵn sàng. Không ghi đè nếu đã có (cấu hình đã mã hoá do người vận hành nhập).
    if (db.hasModel('sys.service.provider')){
        const SP = db.getModel('sys.service.provider');
        const exist = await db.pool.query('SELECT 1 FROM sys_service_provider WHERE id = $1', ['xeca-lilog-btcom']);
        if (exist.rowCount === 0){
            await SP.write({id: 'xeca-lilog-btcom', provider_class: 'xeca-lilog-btcom',
                name: 'XECA Kho vận → Lilog BTCOM', config: {mode: 'log', url: '', token: '', timeoutMs: 10000}});
        }
        // FCM: mode 'log' tới khi dán service account của Firebase project + đổi mode 'fcm' trên UI.
        const fcm = await db.pool.query('SELECT 1 FROM sys_service_provider WHERE id = $1', ['xeca-fcm']);
        if (fcm.rowCount === 0){
            await SP.write({id: 'xeca-fcm', provider_class: 'xeca-fcm', name: 'XECA Kho vận → FCM (app tài xế)',
                config: {mode: 'log', service_account: ''}});
        }
    }
};

/**
 * Mẫu in mặc định của module (SPEC-ycbs01 §8): danh mục + bản ghi res_printable trỏ tới file mẫu trong print-templates/.
 *  - Chưa có mẫu nào của danh mục: tạo.
 *  - Bản ghi vẫn trỏ tới file mặc định của module: cập nhật ánh xạ ô và tuỳ chọn in read_options (file mặc định đổi theo mã nguồn —
 *    vd bỏ ô biển số; phiếu xuất kho giữ khối chữ ký cùng trang, print-templates/phieu-xuat-kho.js READ_OPTIONS).
 *  - Người dùng đã thay mẫu (Cài đặt hệ thống → Mẫu In): KHÔNG ghi đè, chỉ cảnh báo khi ánh xạ ô khác bản mặc định.
 */
async function ensureTemplate(db, {category, name, description, tpl}){
    const Enum = db.getModel('res.enum');
    await Enum.write({id: category, name, module: 'xeca-khovan', category: Enum.categories.PRINTABLE, evalue: category, description},
        {write_only: true});
    const file = path.relative(process.cwd(), tpl.FILE);
    const definition = JSON.stringify(tpl.DEFINITION);
    const readOptions = JSON.stringify(tpl.READ_OPTIONS || {});
    const rows = (await db.pool.query('SELECT id, template, definition, read_options FROM res_printable WHERE category = $1 ORDER BY id',
        [category])).rows;
    if (!rows.length){
        await db.getModel('res.printable').write({
            name: tpl.NAME, template: file, sheet: 0, module: 'xeca-khovan', model: 'kv.request', category,
            // Cột JSON: truyền chuỗi (pg đổi mảng JS thành mảng Postgres).
            definition, read_options: readOptions,
        });
        db.app.logger.info({category}, 'xeca-khovan: đã tạo mẫu in mặc định');
        return;
    }
    const current = rows[0];
    const asText = v => (typeof v === 'string' ? v : JSON.stringify(v == null ? {} : v));
    const curDef = asText(current.definition);
    if (curDef === definition && asText(current.read_options) === readOptions) return;
    if (current.template === file){
        await db.pool.query('UPDATE res_printable SET definition = $2, name = $3, read_options = $4, updated_at = NOW() WHERE id = $1',
            [current.id, definition, tpl.NAME, readOptions]);
        db.app.logger.info({category}, 'xeca-khovan: cập nhật ánh xạ ô của mẫu in mặc định');
    } else if (curDef !== definition){
        // Mẫu người dùng tự tải lên: không đổi gì (kể cả read_options — tuỳ chọn giữ khối chữ ký gắn với bố cục mẫu mặc định).
        db.app.logger.warn({category, template: current.template},
            'xeca-khovan: mẫu in đã được thay — ánh xạ ô khác bản mặc định mới (vd tờ khai bỏ ô biển số, thêm 02 liên); tải mẫu mới ở Mẫu In nếu cần');
    }
}

providers.register_file(path.resolve(__dirname, './providers/lilog-btcom'));
providers.register_file(path.resolve(__dirname, './providers/fcm'));

const nav = new NavigationBuilder();
const rt = new RouteBuilder(root.prefix);
root.nav = nav;
root.ensureTemplate = ensureTemplate; // kiểm thử (test_tokhai.js)
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = root.name;
    next();
});

function render(view, perm){
    return function(req, res, next){
        try {
            req.required(perm);
            res.locals.kv = {statusText: sm.STATUS_TEXT};
            res.render(`xeca-khovan:${view}`);
        } catch (e){
            next(e);
        }
    };
}

/** JSON endpoint cho web vận hành: trả kèm error.details (endpoint chung của Lilog bỏ mất details). */
function jsonCall(method){
    return async function(req, res){
        try {
            req.required(p.VIEW);
            const Request = req.db.getModel('kv.request', {user: req.user});
            const args = Array.isArray(req.body && req.body.args) ? req.body.args : [];
            const result = await Request[method](...args);
            res.json({ok: true, result});
        } catch (e){
            const known = e instanceof KvError || e instanceof ValidationError;
            if (!known) req.core.logger.error({err: e.message, method}, 'xeca-khovan api error');
            res.json({ok: false, code: e.code || 'ERROR', message: e.message, details: e.details || []});
        }
    };
}

/**
 * Gọi model của module từ web (SPEC-ycbs01 §7–§10): chỉ các (model, method) liệt kê dưới; quyền theo permissions() của model.
 * Trả kèm error.details như jsonCall.
 */
const WEB_CALLS = {
    'kv.request': ['exchanges', 'stock'],
    'kv.document': ['list'],
    'kv.tariff': ['list', 'save'],
    'kv.statement': ['list', 'summary', 'lines', 'close', 'confirm', 'feedback', 'adjust'],
    'kv.holiday': ['list', 'set_year'],
    'kv.owner': ['list', 'save'],
    // YCBS-03 đợt 3, Gói F
    'kv.stock.report': ['hubs', 'stock', 'journal', 'nxt', 'reports', 'report_diff'],
};
async function modelCall(req, res){
    try {
        const {model, method} = req.body || {};
        if (!(WEB_CALLS[model] || []).includes(method)) throw new KvError('INVALID_ACTION', `Không gọi được ${model}.${method}`);
        const M = req.db.getModel(model, {user: req.user});
        const perm = M.permissions()[method];
        if (perm !== true) req.required({id: perm});
        const args = Array.isArray(req.body.args) ? req.body.args : [];
        res.json({ok: true, result: await M[method](...args)});
    } catch (e){
        const known = e instanceof KvError || e instanceof ValidationError;
        if (!known) req.core.logger.error({err: e.message}, 'xeca-khovan api error');
        res.json({ok: false, code: e.code || 'ERROR', message: e.message, details: e.details || []});
    }
}

/**
 * In chứng từ (SPEC-ycbs01 §8): tờ khai (xem lại sau bàn giao — thủ kho in trên Lilog) và phiếu xuất kho PX 03 liên (b17).
 * ?id=<kv_document.id>&n=<lần in> — dòng "BẢN IN LẠI LẦN n" theo lần in đã ghi nhật ký. Phạm vi theo yêu cầu (get_visible).
 */
async function printDocument(req, res, next){
    try {
        req.required(p.VIEW);
        const doc = (await req.db.pool.query('SELECT * FROM kv_document WHERE id = $1', [req.query.id])).rows[0];
        if (!doc || !['tokhai', 'px'].includes(doc.kind)) throw new KvError('NOT_FOUND');
        await req.db.getModel('kv.request', {user: req.user}).get_visible(doc.request);
        const last = Number((await req.db.pool.query('SELECT COALESCE(MAX(print_no), 1) AS n FROM kv_document_print WHERE document = $1', [doc.id]))
            .rows[0].n);
        const n = Math.min(Math.max(Number(req.query.n) || last, 1), last);
        const print = require('./lib/print');
        const file = doc.kind === 'tokhai'
            ? await print.render(req.db, tokhai.PRINT_CATEGORY, tokhai.printData(doc, n), {copies: tokhai.copies(doc.no)})
            // printData nhận cả bản chụp lập trước YCBS-03 gói A (ô in tính lại lúc in).
            : await print.render(req.db, px.PRINT_CATEGORY, px.printData(doc.data, n),
                {copies: px.copies(doc.data && doc.data.set_text, (doc.data && doc.data.no) || doc.no)});
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.no)}.pdf"`);
        res.end(file.buffer);
    } catch (e){
        // Lỗi nghiệp vụ (vd máy chủ thiếu phông — YCBS-03 gói A): trả câu rõ ràng thay cho trang lỗi chung.
        if (e instanceof KvError){
            const status = e.code === 'NOT_FOUND' ? 404 : e.code === 'PRINT_FONT_MISSING' ? 503 : 400;
            return res.status(status).type('text/plain; charset=utf-8').send((e.details && e.details.length ? e.details.join('; ') : e.message));
        }
        next(e);
    }
}

/**
 * Xuất bảng kê ra Excel (YCBS-03 §3.3 mục 6): ?id=<kv_statement.id>&from=&to=&kind=&q= — đúng các dòng đang lọc kèm dòng tổng.
 * Mở model dưới tài khoản người gọi nên cùng phạm vi xem với màn hình (chỉ đơn giá của quan hệ được xem).
 */
async function exportStatement(req, res, next){
    try {
        req.required(p.VIEW);
        const {id, from, to, kind, q} = req.query || {};
        const out = await req.db.getModel('kv.statement', {user: req.user}).export_xlsx(String(id || ''), {from, to, kind, q});
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="${out.file_name}"`);
        res.end(out.buffer);
    } catch (e){
        if (e instanceof KvError){
            return res.status(e.code === 'NOT_FOUND' ? 404 : 400).type('text/plain; charset=utf-8')
                .send((e.details && e.details.length ? e.details.join('; ') : e.message));
        }
        next(e);
    }
}

/** Biên bản chênh lệch (YCBS-01 §7.3): trang in (trình duyệt in / lưu PDF), có mã biên bản. */
async function showBbcl(req, res, next){
    try {
        req.required(p.VIEW);
        const doc = (await req.db.pool.query("SELECT * FROM kv_document WHERE id = $1 AND kind = 'bbcl'", [req.query.id])).rows[0];
        if (!doc) throw new KvError('NOT_FOUND');
        const r = await req.db.getModel('kv.request', {user: req.user}).get_visible(doc.request);
        res.locals.doc = doc;
        res.locals.req = r;
        res.render('xeca-khovan:bbcl');
    } catch (e){
        next(e);
    }
}

rt.get('kv-requests', '/', render('requests', p.VIEW));
rt.get('kv-request', '/request', render('request', p.VIEW));
rt.get('kv-trips', '/trips', render('trips', p.VIEW));
rt.get('kv-hubs', '/hubs', render('hubs', p.MANAGE));
rt.get('kv-doc', '/doc', printDocument);
rt.get('kv-bbcl', '/bbcl', showBbcl);
rt.get('kv-font', '/fonts/:file', function(req, res, next){
    if (!FONT_FILES.includes(req.params.file)) return next();
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(path.join(FONT_DIR, req.params.file), {headers: {'Content-Type': 'font/ttf'}});
});
rt.get('kv-statements', '/statements', render('statements', p.VIEW));
// YCBS-03 đợt 3, Gói F: màn Tồn kho trung chuyển + tệp CSV nhật ký / nhập – xuất – tồn — chỉ khi bật xeca-khovan.hub_inventory.enabled.
function hubInventoryOn(req, res, next){
    hubInventory.isOn(req.db.pool).then(on => (on ? next() : res.status(404).type('text/plain; charset=utf-8')
        .send('Chưa bật màn Tồn kho trung chuyển (xeca-khovan.hub_inventory.enabled)')), next);
}
rt.get('kv-hub-inventory', '/hub-inventory', [hubInventoryOn, render('hub-inventory', p.VIEW)]);
rt.get('kv-hub-inventory-export', '/hub-inventory/export', [hubInventoryOn, async function(req, res){
    try {
        req.required(p.VIEW);
        const {hub, from, to, kind} = req.query || {};
        const M = req.db.getModel('kv.stock.report', {user: req.user});
        const body = kind === 'nxt'
            ? hubInventory.csv(hubInventory.NXT_COLS, (await M.nxt(String(hub || ''), from, to)).rows)
            : hubInventory.csv(hubInventory.JOURNAL_COLS, (await M.journal(String(hub || ''), from, to)).lines);
        res.set('Content-Type', 'text/csv; charset=utf-8');
        res.set('Content-Disposition', `attachment; filename="${kind === 'nxt' ? 'nhap-xuat-ton' : 'nhat-ky-nhap-xuat'}-${from}-${to}.csv"`);
        res.send(body);
    } catch (e){
        res.status(e instanceof KvError && e.code === 'NOT_FOUND' ? 404 : 400).type('text/plain; charset=utf-8')
            .send(e.details && e.details.length ? e.details.join('; ') : e.message);
    }
}]);
rt.get('kv-statement-export', '/statements/export', exportStatement);
rt.get('kv-settings', '/settings', render('settings', p.VIEW));
rt.post('kv-api-detail', '/api/detail', jsonCall('detail'));
rt.post('kv-api-act', '/api/act', jsonCall('act'));
rt.post('kv-api-call', '/api/call', modelCall);
rt.build(root.router);

nav.register([
    {parent: 'root', id: 'kv-requests', url: 'kv-requests', text: 'Yêu cầu vận chuyển', p: p.VIEW},
    {parent: 'root', id: 'kv-trips', url: 'kv-trips', text: 'Chuyến giao bưu điện', p: p.VIEW},
    {parent: 'root', id: 'kv-statements', url: 'kv-statements', text: 'Bảng kê tháng', p: p.VIEW},
    {parent: 'root', id: 'kv-hubs', url: 'kv-hubs', text: 'Kho trung chuyển', p: p.MANAGE},
    {parent: 'root', id: 'kv-settings', url: 'kv-settings', text: 'Bảng giá, ngày lễ, nhóm BTCOM', p: p.MANAGE},
]);

root.init = function(app){
    worker.listen(app.db);
    // YCBS-03 đợt 3, Gói F: menu Tồn kho trung chuyển chỉ khi bật thiết lập (đọc lúc khởi động; tắt: menu như bản đang chạy).
    hubInventory.isOn(app.db.pool).then(on => {
        if (on) nav.register([{parent: 'root', id: 'kv-hub-inventory', url: 'kv-hub-inventory', text: 'Tồn kho trung chuyển', p: p.VIEW}]);
    }).catch(() => {});
    // Cài đặt lỗi (không phải lỗi kết nối tạm thời): không mở cổng, thoát mã 1 — lib/install-steps.js.
    holdPortUntil(app, root.install(app.db));
};

module.exports = root;
