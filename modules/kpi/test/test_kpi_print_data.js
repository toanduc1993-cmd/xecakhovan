const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const print_data = require('../lib/print_data');

// rows_in = đúng hình dạng results.by_saleman().rows (mỗi dòng 1 bản gán KPI của 1 người).
const ROWS = [
    { saleman: 1, saleman_name: 'Trần Quang Tuấn', role: 'NVKD', code: 'NHOM3_REVENUE', kpi: 10, kpi_name: 'Doanh số Nhóm 3',
      unit: 'VNĐ', target: 1900000000, actual_value: 2033655000, revenue: 2038155000, lines: [] },
    { saleman: 1, saleman_name: 'Trần Quang Tuấn', role: 'NVKD', code: 'NHOM3_CUST_REPEAT', kpi: 11, kpi_name: 'Thành viên mua lại (Nhóm 3)',
      unit: 'khách hàng', target: 130, actual_value: 120, revenue: null, lines: [] },
    { saleman: 2, saleman_name: 'Hà Mạnh Tùng', role: 'GDKD', code: 'GD_CHANNEL_REVENUE', kpi: 20, kpi_name: 'Chỉ tiêu toàn kênh (GĐ)',
      unit: 'VNĐ', target: 13202072029, actual_value: 12109024299, revenue: 12421055999,
      lines: [
          { key: 'cat', label: 'Rượu', target: 300000000, actual: 80582000, revenue: 96910000 },
          { key: 'rest', label: 'Còn lại', target: 12000000000, actual: 11439674949, revenue: 11735378649 },
          { key: 'vnpost', label: 'VNPOST', target: 902072029, actual: 588767350, revenue: null },
      ] },
];

describe('print_data.build · khối theo chức vụ', () => {
    it('gom mỗi NHÂN SỰ một dòng, KPI khoá theo MÃ loại KPI', async () => {
        const d = await print_data.build(null, { period: '2026-07', rows_in: ROWS });
        assert.equal(d.nvbh.length, 1);
        assert.equal(d.gdkd.length, 1);
        const tuan = d.nvbh[0];
        assert.equal(tuan.name, 'Trần Quang Tuấn');
        assert.equal(tuan.position, 'NVBH');
        assert.equal(tuan.stt, 1);
        // doanh số: td = thực thu (mẫu số tính %), dt = sau chiết khấu
        assert.equal(tuan.NHOM3_REVENUE.ct, 1900000000);
        assert.equal(tuan.NHOM3_REVENUE.td, 2033655000);
        assert.equal(tuan.NHOM3_REVENUE.dt, 2038155000);
        assert.equal(tuan.NHOM3_REVENUE.pct, 107);
        assert.equal(tuan.NHOM3_REVENUE.ratio, 1.07); // ô Excel định dạng %
        // KPI đếm: không có doanh số sau CK
        assert.equal(tuan.NHOM3_CUST_REPEAT.dt, null);
        assert.equal(tuan.NHOM3_CUST_REPEAT.pct, 92.3);
    });
    it('tiêu đề/kỳ + breakdown lines → object khoá theo key (map được bằng đường dẫn)', async () => {
        const d = await print_data.build(null, { period: '2026-07', owner_name: 'BTNET Phú Thọ', rows_in: ROWS });
        assert.equal(d.period_label, '07/2026');
        assert.match(d.title, /TỔNG HỢP KPI KÊNH BTNET - PHÚ THỌ/);      // mẫu Kết quả (ô A2)
        assert.match(d.title_targets, /CHỈ TIÊU BÁN HÀNG KÊNH BTNET THÁNG 07\/2026/); // mẫu Chỉ tiêu (ô A1)
        assert.match(d.title_targets, /Khu vực Phú Thọ/);
        const gd = d.gdkd[0].GD_CHANNEL_REVENUE;
        assert.equal(gd.lines.cat.ct, 300000000);
        assert.equal(gd.lines.cat.td, 80582000);
        assert.equal(gd.lines.rest.dt, 11735378649);
        assert.equal(gd.lines.vnpost.pct, 65.3);
    });
    it('kỳ sai định dạng → lỗi 400', async () => {
        await assert.rejects(() => print_data.build(null, { period: '07-2026', rows_in: [] }), /không hợp lệ/);
    });
});

describe('print_data · nhiều bản gán cùng loại KPI (khác chủ hàng) → cộng dồn', () => {
    it('cộng ct/td/dt, % tính lại trên tổng', async () => {
        const rows = [
            { saleman: 1, saleman_name: 'A', role: 'NVKD', code: 'NHOM3_REVENUE', kpi: 10, unit: 'VNĐ', target: 1000, actual_value: 400, revenue: 500, lines: [] },
            { saleman: 1, saleman_name: 'A', role: 'NVKD', code: 'NHOM3_REVENUE', kpi: 10, unit: 'VNĐ', target: 1000, actual_value: 600, revenue: 700, lines: [] },
        ];
        const d = await print_data.build(null, { period: '2026-07', rows_in: rows });
        const c = d.nvbh[0].NHOM3_REVENUE;
        assert.equal(c.ct, 2000);
        assert.equal(c.td, 1000);
        assert.equal(c.dt, 1200);
        assert.equal(c.pct, 50);
    });
    it('chưa có số liệu (null) KHÔNG hoá 0 — ô để trống, % null', async () => {
        const rows = [{ saleman: 1, saleman_name: 'A', role: 'NVKD', code: 'VNPOST_REVENUE', kpi: 9, unit: 'VNĐ', target: 120, actual_value: null, revenue: null, lines: [] }];
        const d = await print_data.build(null, { period: '2026-07', rows_in: rows });
        assert.equal(d.nvbh[0].VNPOST_REVENUE.td, null);
        assert.equal(d.nvbh[0].VNPOST_REVENUE.pct, null);
        assert.equal(d.nvbh[0].VNPOST_REVENUE.ratio, null);
    });
});

describe('print_data · cột "Tên - SĐT"', () => {
    function dbWithPhones(map) {
        return { getModel: (n) => ({
            search: async () => (n === 'user'
                ? Object.keys(map).map((id) => ({ id: Number(id), party_id: Number(id) * 100 }))
                : Object.keys(map).map((id) => ({ id: Number(id) * 100, mobile: map[id] }))),
        }) };
    }
    it('ghép "Tên - SĐT" từ res_party.mobile (mẫu nghiệp vụ dùng cột này để đối chiếu báo cáo bán hàng)', async () => {
        const d = await print_data.build(dbWithPhones({ 1: '0384777355' }), { period: '2026-07', rows_in: ROWS.slice(0, 2) });
        assert.equal(d.nvbh[0].phone, '0384777355');
        assert.equal(d.nvbh[0].name_phone, 'Trần Quang Tuấn - 0384777355');
    });
    it('thiếu SĐT / nguồn lỗi → chỉ còn tên, KHÔNG vỡ file in', async () => {
        const bad = { getModel: () => ({ search: async () => { throw new Error('mất bảng'); } }) };
        const d = await print_data.build(bad, { period: '2026-07', rows_in: ROWS.slice(0, 2) });
        assert.equal(d.nvbh[0].name_phone, 'Trần Quang Tuấn');
    });
});

describe('print_data · dòng Tổng cộng', () => {
    it('cộng theo từng mã KPI, % trên tổng (dự phòng khi template không dùng công thức SUM)', async () => {
        const rows = [
            { saleman: 1, saleman_name: 'A', role: 'NVKD', code: 'RUOU_COVERAGE', kpi: 5, unit: 'điểm bán', target: 20, actual_value: 9, revenue: null, lines: [] },
            { saleman: 2, saleman_name: 'B', role: 'NVKD', code: 'RUOU_COVERAGE', kpi: 5, unit: 'điểm bán', target: 20, actual_value: 5, revenue: null, lines: [] },
        ];
        const d = await print_data.build(null, { period: '2026-07', rows_in: rows });
        assert.equal(d.total_nvbh.RUOU_COVERAGE.ct, 40);
        assert.equal(d.total_nvbh.RUOU_COVERAGE.td, 14);
        assert.equal(d.total_nvbh.RUOU_COVERAGE.pct, 35);
        assert.equal(d.nvbh[1].stt, 2);
    });
});
