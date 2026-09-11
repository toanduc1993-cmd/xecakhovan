const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const moment = require('moment');

/**
 * chart.js là asset chạy trên browser (không phải CommonJS module) nên nạp bằng vm với các
 * global tối thiểu, rồi lấy definition mà `Vue.component('chart-table', ...)` đăng ký.
 * Chỉ kiểm phần thuần logic (computed + build payload), không dựng DOM.
 */
const CHART_JS = path.join(__dirname, '..', '..', 'assets', 'public', 'chart.js');

const sandbox_calls = { posts: [], alerts: [] };

function loadComponents() {
    const registry = {};
    const sandbox = {
        Vue: { component(name, def) { registry[name] = def; } },
        moment,
        Route: { url: (name) => '/report/' + name },
        alert: (msg) => sandbox_calls.alerts.push(msg),
        console,
        globalThis: undefined,
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(CHART_JS, 'utf8'), sandbox, { filename: CHART_JS });
    return registry;
}

const components = loadComponents();
const def = components['chart-table'];

/** Dựng instance giả: gắn computed thành getter + bind methods vào cùng một object. */
function makeTable(config, rows, opts = {}) {
    const inst = {
        config,
        title: opts.title || '',
        columns: config.columns || [],
        rows: rows || [],
        search_text: opts.search_text || '',
        page: 1,
        busy: false,
        exporting: false,
        $http: {
            post(url, payload) {
                sandbox_calls.posts.push({ url, payload });
                return { then() {} };  //không resolve: chỉ cần kiểm payload, khỏi cần DOM
            },
        },
    };
    for (const key of Object.keys(def.computed)) {
        Object.defineProperty(inst, key, { get: () => def.computed[key].call(inst) });
    }
    for (const key of Object.keys(def.methods)) {
        inst[key] = def.methods[key].bind(inst);
    }
    return inst;
}

const COLUMNS = [
    { key: '$index', label: 'STT' },
    { key: 'customer_name', label: 'TÊN KH' },
    { key: 'effective_date', label: 'NGÀY', format: 'date' },
    { key: 'collected_amount', label: 'TIỀN THU', format: 'number' },
];
const ROWS = [
    { customer_name: 'Cửa hàng An', effective_date: '2026-01-15T00:00:00.000Z', collected_amount: 1500000 },
    { customer_name: 'Cửa hàng Bình', effective_date: '2026-02-20T00:00:00.000Z', collected_amount: -250000 },
];

beforeEach(() => { sandbox_calls.posts = []; sandbox_calls.alerts = []; });

describe('chart-table can_export · nút Xuất Excel bật mặc định cho mọi visual bảng', () => {
    it('should bật export khi visual không khai báo cờ nào', () => {
        const t = makeTable({ columns: COLUMNS }, ROWS);
        assert.equal(t.can_export, true);
    });

    it('should bật export khi visual set exportable: true', () => {
        const t = makeTable({ columns: COLUMNS, exportable: true }, ROWS);
        assert.equal(t.can_export, true);
    });

    it('should reject export khi visual set exportable: false tường minh', () => {
        const t = makeTable({ columns: COLUMNS, exportable: false }, ROWS);
        assert.equal(t.can_export, false);
    });
});

describe('chart-table export_base · tên file tải về', () => {
    it('should dùng export_filename khi visual khai báo', () => {
        const t = makeTable({ columns: COLUMNS, export_filename: 'bao-cao-doi-soat' }, ROWS, { title: 'Chi tiết tiền thu' });
        assert.equal(t.export_base, 'bao-cao-doi-soat');
    });

    it('should fallback về tên visual khi không có export_filename', () => {
        const t = makeTable({ columns: COLUMNS }, ROWS, { title: 'Chi tiết tiền thu' });
        assert.equal(t.export_base, 'Chi tiết tiền thu');
    });

    it('should fallback về "export" khi không có cả export_filename lẫn tên visual', () => {
        const t = makeTable({ columns: COLUMNS }, ROWS);
        assert.equal(t.export_base, 'export');
    });
});

describe('chart-table export_excel · xuất đúng dữ liệu đang hiển thị', () => {
    it('should gửi toàn bộ dòng khi không lọc gì', () => {
        const t = makeTable({ columns: COLUMNS }, ROWS);
        t.export_excel();
        assert.equal(sandbox_calls.posts.length, 1);
        const { url, payload } = sandbox_calls.posts[0];
        assert.equal(url, '/report/rp-export-table');
        assert.equal(payload.rows.length, 2);
        //Object dựng trong vm context khác prototype với Object của test -> so sánh qua JSON.
        assert.deepEqual(JSON.parse(JSON.stringify(payload.columns)), [
            { col: 'c0', label: 'STT' },
            { col: 'c1', label: 'TÊN KH' },
            { col: 'c2', label: 'NGÀY' },
            { col: 'c3', label: 'TIỀN THU' },
        ]);
    });

    it('should chỉ gửi dòng khớp ô tìm kiếm — file phải khớp cái đang nhìn thấy', () => {
        const config = { columns: COLUMNS, searchable: true, search_fields: ['customer_name'] };
        const t = makeTable(config, ROWS, { search_text: 'Bình' });
        assert.equal(t.displayed_rows.length, 1);
        t.export_excel();
        const payload = sandbox_calls.posts[0].payload;
        assert.equal(payload.rows.length, 1);
        assert.equal(payload.rows[0].c1, 'Cửa hàng Bình');
    });

    it('should gửi cả dòng ngoài trang hiện tại khi bảng có phân trang', () => {
        const t = makeTable({ columns: COLUMNS, page_size: 1 }, ROWS);
        assert.equal(t.paged_rows.length, 1, 'màn hình chỉ hiện 1 dòng');
        t.export_excel();
        assert.equal(sandbox_calls.posts[0].payload.rows.length, 2, 'file phải đủ dòng sau lọc');
    });

    it('should đánh số cột $index theo thứ tự dòng xuất', () => {
        const t = makeTable({ columns: COLUMNS }, ROWS);
        t.export_excel();
        const rows = sandbox_calls.posts[0].payload.rows;
        assert.equal(rows[0].c0, 1);
        assert.equal(rows[1].c0, 2);
    });

    it('should format ngày theo cột và giữ số ở kiểu số cho Excel tính tổng', () => {
        const t = makeTable({ columns: COLUMNS }, ROWS);
        t.export_excel();
        const rows = sandbox_calls.posts[0].payload.rows;
        assert.equal(rows[0].c2, moment(ROWS[0].effective_date).format('DD/MM/YYYY'));
        assert.equal(typeof rows[0].c3, 'number');
        assert.equal(rows[1].c3, -250000);
    });

    it('should reject khi không còn dòng nào sau khi lọc', () => {
        const config = { columns: COLUMNS, searchable: true, search_fields: ['customer_name'] };
        const t = makeTable(config, ROWS, { search_text: 'không-có-khách-này' });
        t.export_excel();
        assert.equal(sandbox_calls.posts.length, 0);
    });

    it('should reject khi vượt 20000 dòng và nói rõ lý do cho người dùng', () => {
        const rows = new Array(20001).fill({ customer_name: 'X', collected_amount: 1 });
        const t = makeTable({ columns: COLUMNS }, rows);
        t.export_excel();
        assert.equal(sandbox_calls.posts.length, 0);
        assert.equal(sandbox_calls.alerts.length, 1);
        assert.match(sandbox_calls.alerts[0], /20000/);
    });

    it('should reject lần nhấn thứ hai khi đang xuất', () => {
        const t = makeTable({ columns: COLUMNS }, ROWS);
        t.export_excel();
        t.export_excel();
        assert.equal(sandbox_calls.posts.length, 1);
    });
});
