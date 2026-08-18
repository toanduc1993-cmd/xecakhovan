/**
 * lib/results_report.js — Mẫu in KẾT QUẢ KPI (1 sheet): như mẫu tổng hợp nhưng mỗi cột
 * chỉ tiêu kèm thêm 2 cột Thực đạt + % so với chỉ tiêu.
 *   - Mục I  "KẾT QUẢ DOANH SỐ KÊNH (GIÁM ĐỐC)" — mức TỔNG kênh: Tổng cộng / G20 / Phân phối,
 *     mỗi cái Chỉ tiêu / Thực đạt / %. (Nhóm thành viên KHÔNG có thực đạt nên không liệt kê.)
 *   - Mục II "KẾT QUẢ KPI NHÂN VIÊN BÁN HÀNG" — KPI1 mua lại / KPI2 combo / KPI3 (Combo, Bậc thang),
 *     mỗi cái Chỉ tiêu / Thực đạt / %.
 *
 * Nguồn số: results.by_saleman({period, from, to, owner}) — thực đạt = thực thu kế toán,
 * % = thực thu / chỉ tiêu (tháng). Thực đạt theo khoảng Từ/Đến ngày đang chọn (mặc định trọn tháng).
 *
 * Tách build_section1/2 (THUẦN) khỏi render(Cell,...) để test trên macOS (fake Cell).
 */
const results = require('./results');

function load_aspose() {
    let Cell;
    try { Cell = require('aspose.cells.node'); } catch (e) { return null; }
    if (!Cell || Cell.__localStub || !Cell.Workbook) return null;
    return Cell;
}

function parse_period(period) {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(period || ''));
    if (!m) {
        const e = new Error(`Kỳ "${period || ''}" không hợp lệ (định dạng YYYY-MM)`);
        e.status = 400;
        throw e;
    }
    return { year: m[1], month: m[2] };
}

/** Ép số; rỗng/không phải số → undefined (ô để trống). */
function numv(v) {
    if (v === null || v === undefined || v === '') return undefined;
    const n = Number(v);
    return Number.isNaN(n) ? undefined : n;
}

/** 1 nhóm metric = 3 cột Chỉ tiêu / Thực đạt / % (id theo prefix). */
function metric_group(label, prefix) {
    return {
        label,
        cols: [
            { id: prefix + '_ct', leaf: 'Chỉ tiêu', kind: 'num', width: 16 },
            { id: prefix + '_td', leaf: 'Thực đạt', kind: 'num', width: 16 },
            { id: prefix + '_pct', leaf: '%', kind: 'pct', width: 9 },
        ],
    };
}

function pct_of(ct, td) {
    return (typeof ct === 'number' && ct > 0 && typeof td === 'number')
        ? Math.round((td / ct) * 1000) / 10 : undefined;
}

// ---------------------------------------------------------------------------
// Mục I — kết quả kênh (giám đốc), mức TỔNG kênh.
// dirRows = các dòng by_saleman có object='channel_revenue' (mỗi giám đốc 1 dòng),
// kèm lines [{key:'oem'...},{key:'khac'...}].
// ---------------------------------------------------------------------------
function build_section1(dirRows, period) {
    const { year, month } = parse_period(period);
    const rows = dirRows.map((r, i) => {
        const oem = (r.lines || []).find((l) => l.key === 'oem') || {};
        const khac = (r.lines || []).find((l) => l.key === 'khac') || {};
        return {
            stt: i + 1, region: '', name: r.saleman_name || String(r.saleman), position: 'Giám đốc dự án BTNET',
            tong_ct: numv(r.target), tong_td: numv(r.actual_value), tong_pct: numv(r.pct),
            g20_ct: numv(oem.target), g20_td: numv(oem.actual), g20_pct: numv(oem.pct),
            pp_ct: numv(khac.target), pp_td: numv(khac.actual), pp_pct: numv(khac.pct),
        };
    });
    return {
        section_title: 'I. KẾT QUẢ DOANH SỐ KÊNH (GIÁM ĐỐC)',
        banner: `KẾT QUẢ THÁNG ${month}/${year}\n(VNĐ, thực thu kế toán)`,
        fixed: [
            { id: 'stt', label: 'STT', width: 6 },
            { id: 'region', label: 'Khu vực', width: 14 },
            { id: 'name', label: 'Nhân viên phụ trách', width: 24 },
            { id: 'position', label: 'Chức vụ', width: 20 },
        ],
        metric_groups: [
            metric_group('TỔNG CỘNG (toàn kênh)', 'tong'),
            metric_group('Hàng G20', 'g20'),
            metric_group('Hàng Phân phối', 'pp'),
        ],
        rows,
    };
}

// ---------------------------------------------------------------------------
// Mục II — kết quả KPI NVKD. rows = by_saleman (đã loại channel); defMap: id→{code,object}.
// ---------------------------------------------------------------------------
function build_section2(rows, defMap, period) {
    const { year, month } = parse_period(period);
    const objOf = (r) => (defMap[r.kpi] || {}).object;
    const codeOf = (r) => (defMap[r.kpi] || {}).code;
    const bySaleman = new Map();
    for (const r of rows) {
        if (!bySaleman.has(r.saleman)) {
            bySaleman.set(r.saleman, { saleman: r.saleman, name: r.saleman_name || String(r.saleman), k1: {}, k2: {}, k3c: {}, k3b: {} });
        }
        const p = bySaleman.get(r.saleman);
        if (codeOf(r) === 'CUST_REPEAT') {
            p.k1 = { ct: numv(r.target), td: numv(r.actual_value), pct: numv(r.pct) };
        } else if (objOf(r) === 'combo') {
            p.k2 = { ct: numv(r.target), td: numv(r.actual_value), pct: numv(r.pct) };
        // KPI3 của mẫu in = Combo + Bậc thang: cặp 1 dùng đúng 2 key này nên nhận chung
        // với loại "Doanh số" cũ (4 rổ, ngưng dùng).
        } else if (objOf(r) === 'revenue_collected' || objOf(r) === 'revenue_pair1') {
            const c = (r.lines || []).find((l) => l.key === 'combo') || {};
            const b = (r.lines || []).find((l) => l.key === 'bac_thang') || {};
            p.k3c = { ct: numv(c.target), td: numv(c.actual), pct: numv(c.pct) };
            p.k3b = { ct: numv(b.target), td: numv(b.actual), pct: numv(b.pct) };
        }
    }
    const people = [...bySaleman.values()]
        .sort((x, y) => String(x.name).localeCompare(String(y.name), 'vi') || x.saleman - y.saleman);
    const drows = people.map((p, i) => ({
        stt: i + 1, name: p.name, position: 'Nhân viên bán hàng',
        k1_ct: p.k1.ct, k1_td: p.k1.td, k1_pct: p.k1.pct,
        k2_ct: p.k2.ct, k2_td: p.k2.td, k2_pct: p.k2.pct,
        k3c_ct: p.k3c.ct, k3c_td: p.k3c.td, k3c_pct: p.k3c.pct,
        k3b_ct: p.k3b.ct, k3b_td: p.k3b.td, k3b_pct: p.k3b.pct,
        note: '',
    }));
    const sum = (k) => {
        let s = 0, h = false;
        for (const p of drows) { if (typeof p[k] === 'number') { s += p[k]; h = true; } }
        return h ? s : undefined;
    };
    const total = {};
    for (const pre of ['k1', 'k2', 'k3c', 'k3b']) {
        total[pre + '_ct'] = sum(pre + '_ct');
        total[pre + '_td'] = sum(pre + '_td');
        total[pre + '_pct'] = pct_of(total[pre + '_ct'], total[pre + '_td']);
    }
    return {
        section_title: 'II. KẾT QUẢ KPI NHÂN VIÊN BÁN HÀNG',
        banner: `KẾT QUẢ THÁNG ${month}/${year}`,
        fixed: [
            { id: 'stt', label: 'STT', width: 6 },
            { id: 'name', label: 'Nhân viên phụ trách', width: 24 },
            { id: 'position', label: 'Chức vụ', width: 18 },
        ],
        metric_groups: [
            metric_group('KPI 1 - Số lượng KH mua lại', 'k1'),
            metric_group('KPI 2 - Combo trọng điểm', 'k2'),
            metric_group('KPI 3 - DS hàng Combo', 'k3c'),
            metric_group('KPI 3 - DS hàng Bậc thang', 'k3b'),
        ],
        trailing: [{ id: 'note', label: 'Ghi chú', width: 24 }],
        rows: drows,
        total,
        total_label: 'Tổng',
    };
}

function flatten_columns(layout) {
    const cols = [];
    for (const f of layout.fixed) cols.push(Object.assign({ role: 'fixed' }, f));
    for (const g of layout.metric_groups) for (const c of g.cols) cols.push(Object.assign({ role: 'metric' }, c));
    for (const t of (layout.trailing || [])) cols.push(Object.assign({ role: 'trailing' }, t));
    return cols;
}

function make_styles(Cell, wb) {
    const { TextAlignmentType, BorderType, CellBorderType, Color } = Cell;
    const bordered = (s) => {
        for (const bt of [BorderType.TopBorder, BorderType.BottomBorder, BorderType.LeftBorder, BorderType.RightBorder]) {
            s.setBorder(bt, CellBorderType.Thin, Color.Black);
        }
        return s;
    };
    const section = wb.createStyle();
    section.getFont().setIsBold(true); section.getFont().setSize(12);
    const header = bordered(wb.createStyle());
    header.getFont().setIsBold(true);
    header.setHorizontalAlignment(TextAlignmentType.Center); header.setVerticalAlignment(TextAlignmentType.Center);
    header.setIsTextWrapped(true);
    const text = bordered(wb.createStyle());
    text.setVerticalAlignment(TextAlignmentType.Center); text.setIsTextWrapped(true);
    const text_center = bordered(wb.createStyle());
    text_center.setHorizontalAlignment(TextAlignmentType.Center); text_center.setVerticalAlignment(TextAlignmentType.Center);
    const number = bordered(wb.createStyle());
    number.setCustom('#,##0'); number.setVerticalAlignment(TextAlignmentType.Center);
    const pct = bordered(wb.createStyle());
    pct.setCustom('0.0'); pct.setHorizontalAlignment(TextAlignmentType.Center); pct.setVerticalAlignment(TextAlignmentType.Center);
    const total_text = bordered(wb.createStyle());
    total_text.getFont().setIsBold(true);
    total_text.setHorizontalAlignment(TextAlignmentType.Center); total_text.setVerticalAlignment(TextAlignmentType.Center);
    const total_number = bordered(wb.createStyle());
    total_number.getFont().setIsBold(true); total_number.setCustom('#,##0'); total_number.setVerticalAlignment(TextAlignmentType.Center);
    const total_pct = bordered(wb.createStyle());
    total_pct.getFont().setIsBold(true); total_pct.setCustom('0.0'); total_pct.setHorizontalAlignment(TextAlignmentType.Center);
    return { section, header, text, text_center, number, pct, total_text, total_number, total_pct };
}

function mkPut(cells) {
    return (r, c, v, style) => {
        const cell = cells.get(r, c);
        if (v !== undefined && v !== null && v !== '') cell.putValue(v);
        cell.setStyle(style);
    };
}

/** Render 1 mục (header 3 tầng: banner → tên nhóm metric → Chỉ tiêu/Thực đạt/%). Trả row kế tiếp. */
function render_section(cells, st, put, layout, startRow) {
    const cols = flatten_columns(layout);
    const F = layout.fixed.length;
    const M = layout.metric_groups.reduce((s, g) => s + g.cols.length, 0);
    const ncols = cols.length;
    const r0 = startRow;
    put(r0, 0, layout.section_title, st.section); cells.merge(r0, 0, 1, ncols);
    const t1 = r0 + 1, t2 = r0 + 2, t3 = r0 + 3, data = r0 + 4;
    cols.forEach((col, c) => { if (col.width) cells.setColumnWidth(c, col.width); });
    // Cột cố định trái: merge dọc 3 tầng
    for (let c = 0; c < F; c++) { put(t1, c, layout.fixed[c].label, st.header); cells.merge(t1, c, 3, 1); }
    // Banner phủ vùng metric
    put(t1, F, layout.banner, st.header); cells.merge(t1, F, 1, M);
    // Cột cố định phải (Ghi chú): merge dọc 3 tầng
    let tc = F + M;
    for (const t of (layout.trailing || [])) { put(t1, tc, t.label, st.header); cells.merge(t1, tc, 3, 1); tc += 1; }
    // Tên nhóm metric (t2) + nhãn lá Chỉ tiêu/Thực đạt/% (t3)
    let mc = F;
    for (const g of layout.metric_groups) {
        put(t2, mc, g.label, st.header);
        if (g.cols.length > 1) cells.merge(t2, mc, 1, g.cols.length);
        g.cols.forEach((leaf, i) => put(t3, mc + i, leaf.leaf, st.header));
        mc += g.cols.length;
    }
    cells.setRowHeight(t2, 28); cells.setRowHeight(t3, 30);
    // Dữ liệu
    layout.rows.forEach((row, i) => {
        const rr = data + i;
        cols.forEach((col, c) => {
            const v = row[col.id];
            let style;
            if (col.role === 'metric') style = (typeof v === 'number') ? (col.kind === 'pct' ? st.pct : st.number) : st.text_center;
            else style = (col.id === 'stt') ? st.text_center : st.text;
            put(rr, c, v, style);
        });
    });
    let next = data + layout.rows.length;
    if (layout.total) {
        const rt = next;
        put(rt, 0, layout.total_label || 'Tổng', st.total_text); cells.merge(rt, 0, 1, F);
        for (let c = F; c < ncols; c++) {
            const col = cols[c];
            const v = (col.role === 'metric') ? layout.total[col.id] : undefined;
            put(rt, c, v, typeof v === 'number' ? (col.kind === 'pct' ? st.total_pct : st.total_number) : st.total_text);
        }
        next = rt + 1;
    }
    return next;
}

/** Vẽ cả 2 mục vào 1 sheet. */
function render(Cell, { section1, section2 }) {
    const wb = new Cell.Workbook();
    const st = make_styles(Cell, wb);
    const ws = wb.getWorksheets().get(0);
    ws.setName('Kết quả KPI');
    const cells = ws.getCells();
    const put = mkPut(cells);
    let r = 0;
    if (section1) r = render_section(cells, st, put, section1, r) + 2;
    if (section2) render_section(cells, st, put, section2, r);
    return wb;
}

/** Builder chính: by_saleman(kỳ + khoảng ngày + chủ hàng) → Buffer xlsx 1 sheet. */
async function build_workbook(db, { period, from, to, owner, _cell } = {}) {
    if (!period) {
        const e = new Error('Thiếu kỳ (period) — chọn kỳ trước khi xuất Excel');
        e.status = 400; throw e;
    }
    parse_period(period);
    const { rows } = await results.by_saleman(db, { period, from, to, owner });
    const ids = [...new Set(rows.map((r) => r.kpi))];
    const defs = ids.length
        ? await db.getModel('kpi.definition').search([['id', 'IN', ids]], { fields: ['id', 'code', 'object'] }) : [];
    const defMap = {};
    for (const d of defs) defMap[d.id] = d;
    const isChannel = (r) => (defMap[r.kpi] || {}).object === 'channel_revenue';
    const dirRows = rows.filter(isChannel);
    const nvkdRows = rows.filter((r) => !isChannel(r));
    const section1 = dirRows.length ? build_section1(dirRows, period) : null;
    const section2 = nvkdRows.length ? build_section2(nvkdRows, defMap, period) : null;
    if (!section1 && !section2) {
        const e = new Error(`Kỳ ${period} chưa gán KPI nào`);
        e.status = 400; throw e;
    }
    const Cell = _cell || load_aspose();
    if (!Cell) {
        const e = new Error('Xuất Excel cần thư viện aspose.cells.node — chỉ chạy trên server Linux.');
        e.status = 501; throw e;
    }
    const wb = render(Cell, { section1, section2 });
    return Buffer.from(wb.save(Cell.SaveFormat.Xlsx));
}

module.exports = {
    load_aspose, make_styles, build_section1, build_section2,
    render_section, render, build_workbook,
};
