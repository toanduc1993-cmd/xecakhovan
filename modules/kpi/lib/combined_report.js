/**
 * lib/combined_report.js — Xuất 1 file .xlsx GỘP (1 SHEET) sau khi gán xong KPI cả kỳ:
 *   - Mục I  "CHỈ TIÊU DOANH SỐ THEO NHÓM THÀNH VIÊN" = ma trận chỉ tiêu kênh (giám đốc).
 *   - Mục II "CHỈ TIÊU NHÂN VIÊN BÁN HÀNG"            = lưới KPI NVKD (KPI1 mua lại /
 *     KPI2 combo trọng điểm / KPI3 doanh số tách Combo + Bậc thang).
 * Cả 2 mục NẰM CHUNG 1 sheet (Mục I trên, Mục II dưới).
 *
 * Quy ước chốt với nghiệp vụ:
 *   - KHÔNG cột VNPOST/Rượu (không lấy từ hệ thống).
 *   - Chức vụ mặc định theo loại: Mục I = "Giám đốc dự án BTNET", Mục II = "Nhân viên bán hàng".
 *     Khu vực để trống (điền tay).
 *   - Map loại KPI ở Mục II: code 'CUST_REPEAT' → KPI1; object 'combo' → KPI2; object
 *     'revenue_collected' → KPI3 (revenue_lines: combo / bac_thang).
 *
 * Tách build_section1/build_section2 (THUẦN) khỏi render(Cell, ...) để test trên macOS
 * (fake Cell). aspose.cells.node chỉ render thật trên Linux x64.
 */
const channel_report = require('./channel_report');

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

/** Ép số (pg numeric trả string); rỗng → undefined. */
function num(v) {
    if (v === null || v === undefined || v === '') return undefined;
    const n = Number(v);
    return Number.isNaN(n) ? v : n;
}

/** Số nguyên có dấu chấm ngăn nghìn (cho ghi chú "tối thiểu … đồng"). */
function fmt_int(n) {
    return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

// ---------------------------------------------------------------------------
// Mục I — Chỉ tiêu kênh (giám đốc). Cấu trúc như channel_report nhưng nhãn cột
// "Nhân viên phụ trách" + chức vụ mặc định "Giám đốc dự án BTNET", không VNPOST/Rượu.
// ---------------------------------------------------------------------------
function build_section1(matrix, period) {
    const { year, month } = parse_period(period);
    const oemNote = matrix.ratio.uniform
        ? `HÀNG G20\n(không thấp hơn ${matrix.ratio.oem}% chỉ tiêu tổng tháng)` : 'HÀNG G20';
    const khacNote = matrix.ratio.uniform
        ? `HÀNG PHÂN PHỐI\n(không thấp hơn ${matrix.ratio.khac}% chỉ tiêu tổng tháng)` : 'HÀNG PHÂN PHỐI';

    const fixed = [
        { id: 'stt', label: 'STT', width: 6 },
        { id: 'region', label: 'Khu vực', width: 14 },
        { id: 'name', label: 'Nhân viên phụ trách', width: 24 },
        { id: 'position', label: 'Chức vụ', width: 20 },
    ];
    const blocks = [{ key: 'total', label: 'TỔNG CÁC NHÓM THÀNH VIÊN' }]
        .concat(matrix.groups.map((g) => ({ key: 'g' + g.id, gid: g.id, label: g.name })));

    const columns = fixed.slice();
    const group_headers = [];
    for (const blk of blocks) {
        const from = columns.length;
        columns.push({ id: blk.key + ':tong', label: 'TỔNG CỘNG', numeric: true, width: 16 });
        columns.push({ id: blk.key + ':g20', label: oemNote, numeric: true, width: 18 });
        columns.push({ id: blk.key + ':khac', label: khacNote, numeric: true, width: 18 });
        group_headers.push({ label: blk.label, from, span: 3 });
    }

    const rows = matrix.rows.map((r, i) => {
        const cells = { stt: i + 1, region: '', name: r.saleman_name || String(r.saleman), position: 'Giám đốc dự án BTNET' };
        cells['total:tong'] = num(r.total.tong);
        cells['total:g20'] = num(r.total.g20);
        cells['total:khac'] = num(r.total.khac);
        for (const g of matrix.groups) {
            const bg = r.byGroup[g.id];
            if (bg) {
                cells['g' + g.id + ':tong'] = num(bg.tong);
                cells['g' + g.id + ':g20'] = num(bg.g20);
                cells['g' + g.id + ':khac'] = num(bg.khac);
            }
        }
        return { cells };
    });

    return {
        section_title: 'I. CHỈ TIÊU DOANH SỐ THEO NHÓM THÀNH VIÊN',
        header_title: `CHỈ TIÊU THÁNG ${month}/${year}\n(VNĐ, tính theo số kế toán thực thu)`,
        columns,
        fixed_count: fixed.length,
        group_headers,
        rows,
    };
}

// ---------------------------------------------------------------------------
// Mục II — KPI NVKD. Cột cố định: STT, Nhân viên phụ trách, Chức vụ, KPI1, KPI2,
// KPI3(Combo, Bậc thang), Ghi chú. assignments đã gắn def_code/def_object.
// nameMap: id sản phẩm combo → tên (cho ô KPI2 "Tổng số lượng …: N combo").
// ---------------------------------------------------------------------------
function build_section2(assignments, period, nameMap) {
    const { year, month } = parse_period(period);
    const names = nameMap || {};
    const bySaleman = new Map();
    for (const a of assignments) {
        if (!bySaleman.has(a.saleman)) {
            bySaleman.set(a.saleman, {
                saleman: a.saleman, name: a.saleman_name || String(a.saleman),
                kpi1: null, kpi2_text: '', kpi3_combo: null, kpi3_bac: null, notes: [],
            });
        }
        const p = bySaleman.get(a.saleman);
        if (a.note && String(a.note).trim()) p.notes.push(String(a.note).trim());
        if (a.def_code === 'CUST_REPEAT') {
            p.kpi1 = num(a.target);
        } else if (a.def_object === 'combo') {
            if (a.meta && a.meta.combo_mode === 'all') {
                p.kpi2_text = `Tất cả combo: ${num(a.target) || 0} combo`;
            } else {
                const combos = (a.meta && Array.isArray(a.meta.combos)) ? a.meta.combos : [];
                const labels = combos.map((c) => names[Number(c.product)] || ('SP#' + c.product));
                p.kpi2_text = labels.length ? `Tổng số lượng ${labels.join(' + ')}: ${num(a.target) || 0} combo` : '';
            }
        // Cặp 1 dùng chung 2 key combo/bac_thang với loại "Doanh số" cũ (4 rổ, ngưng dùng).
        } else if (a.def_object === 'revenue_collected' || a.def_object === 'revenue_pair1') {
            const lines = (a.meta && Array.isArray(a.meta.revenue_lines)) ? a.meta.revenue_lines : [];
            for (const l of lines) {
                if (l.key === 'combo') p.kpi3_combo = num(l.target);
                else if (l.key === 'bac_thang') p.kpi3_bac = num(l.target);
            }
        }
    }
    const people = [...bySaleman.values()]
        .sort((x, y) => String(x.name).localeCompare(String(y.name), 'vi') || x.saleman - y.saleman);
    const rows = people.map((p, i) => ({
        stt: i + 1, name: p.name, position: 'Nhân viên bán hàng',
        kpi1: p.kpi1, kpi2_text: p.kpi2_text, kpi3_combo: p.kpi3_combo, kpi3_bac: p.kpi3_bac,
        note: p.notes.join('\n'),
    }));
    const sum = (k) => {
        let s = 0, has = false;
        for (const p of rows) { if (typeof p[k] === 'number') { s += p[k]; has = true; } }
        return has ? s : undefined;
    };
    const minOf = (k) => {
        const vals = rows.map((p) => p[k]).filter((v) => typeof v === 'number');
        return vals.length ? Math.min(...vals) : null;
    };
    return {
        section_title: 'II. CHỈ TIÊU NHÂN VIÊN BÁN HÀNG',
        banner: `CHỈ TIÊU THÁNG ${month}/${year}`,
        rows,
        total: { kpi1: sum('kpi1'), kpi3_combo: sum('kpi3_combo'), kpi3_bac: sum('kpi3_bac') },
        min: { combo: minOf('kpi3_combo'), bac: minOf('kpi3_bac') },
    };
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
    const total_text = bordered(wb.createStyle());
    total_text.getFont().setIsBold(true);
    total_text.setHorizontalAlignment(TextAlignmentType.Center); total_text.setVerticalAlignment(TextAlignmentType.Center);
    const total_number = bordered(wb.createStyle());
    total_number.getFont().setIsBold(true); total_number.setCustom('#,##0'); total_number.setVerticalAlignment(TextAlignmentType.Center);
    const sign = wb.createStyle();
    sign.getFont().setIsBold(true); sign.setHorizontalAlignment(TextAlignmentType.Center);
    return { section, header, text, text_center, number, total_text, total_number, sign };
}

function mkPut(cells) {
    return (r, c, v, style) => {
        const cell = cells.get(r, c);
        if (v !== undefined && v !== null && v !== '') cell.putValue(v);
        cell.setStyle(style);
    };
}

/** Mục I — header 3 tầng + dữ liệu giám đốc. Trả về row kế tiếp. */
function render_section1(cells, st, put, layout, startRow) {
    const ncols = layout.columns.length;
    const fc = layout.fixed_count;
    const r0 = startRow;
    put(r0, 0, layout.section_title, st.section); cells.merge(r0, 0, 1, ncols);
    layout.columns.forEach((col, c) => {
        cells.setColumnWidth(c, col.width || 14);
        if (c < fc) { put(r0 + 1, c, col.label, st.header); cells.merge(r0 + 1, c, 3, 1); }
    });
    put(r0 + 1, fc, layout.header_title, st.header); cells.merge(r0 + 1, fc, 1, ncols - fc);
    for (const gh of layout.group_headers) { put(r0 + 2, gh.from, gh.label, st.header); cells.merge(r0 + 2, gh.from, 1, gh.span); }
    for (let c = fc; c < ncols; c++) put(r0 + 3, c, layout.columns[c].label, st.header);
    cells.setRowHeight(r0 + 3, 42);
    layout.rows.forEach((row, i) => layout.columns.forEach((col, c) => {
        const v = row.cells[col.id];
        put(r0 + 4 + i, c, v, col.numeric && typeof v === 'number' ? st.number : st.text);
    }));
    return r0 + 4 + layout.rows.length;
}

/** Mục II — header 3 tầng (cố định theo mockup) + dữ liệu NVKD + dòng Tổng. Trả về row kế tiếp. */
function render_section2(cells, st, put, layout, startRow) {
    const NC = 8; // STT, Nhân viên, Chức vụ, KPI1, KPI2, KPI3-Combo, KPI3-Bậc thang, Ghi chú
    const widths = [6, 24, 20, 16, 34, 18, 18, 26];
    widths.forEach((w, c) => cells.setColumnWidth(c, w));
    const r0 = startRow;
    put(r0, 0, layout.section_title, st.section); cells.merge(r0, 0, 1, NC);

    const t1 = r0 + 1, t2 = r0 + 2, t3 = r0 + 3, data = r0 + 4;
    // Tầng 1: cột cố định + Ghi chú merge dọc 3 tầng; banner kỳ merge ngang khối KPI (3..6)
    put(t1, 0, 'STT', st.header); cells.merge(t1, 0, 3, 1);
    put(t1, 1, 'Nhân viên phụ trách', st.header); cells.merge(t1, 1, 3, 1);
    put(t1, 2, 'Chức vụ', st.header); cells.merge(t1, 2, 3, 1);
    put(t1, 3, layout.banner, st.header); cells.merge(t1, 3, 1, 4);
    put(t1, 7, 'Ghi chú', st.header); cells.merge(t1, 7, 3, 1);
    // Tầng 2: KPI1 + KPI2 merge dọc 2 tầng; KPI3 merge ngang 2 cột
    put(t2, 3, 'KPI 1 - Số lượng khách hàng mua lại', st.header); cells.merge(t2, 3, 2, 1);
    put(t2, 4, 'KPI 2 - Số lượng Combo/Sản phẩm trọng điểm', st.header); cells.merge(t2, 4, 2, 1);
    put(t2, 5, 'KPI 3 - Doanh số\n(VNĐ, tính theo số kế toán thực thu)', st.header); cells.merge(t2, 5, 1, 2);
    // Tầng 3: 2 cột con của KPI3
    const comboNote = layout.min.combo != null
        ? `Doanh số hàng Combo\n(tối thiểu ${fmt_int(layout.min.combo)} đồng)` : 'Doanh số hàng Combo';
    const bacNote = layout.min.bac != null
        ? `Doanh số hàng bậc thang\n(tối thiểu ${fmt_int(layout.min.bac)} đồng)` : 'Doanh số hàng bậc thang';
    put(t3, 5, comboNote, st.header);
    put(t3, 6, bacNote, st.header);
    cells.setRowHeight(t2, 30); cells.setRowHeight(t3, 42);

    // Dữ liệu
    layout.rows.forEach((row, i) => {
        const rr = data + i;
        put(rr, 0, row.stt, st.text_center);
        put(rr, 1, row.name, st.text);
        put(rr, 2, row.position, st.text);
        put(rr, 3, row.kpi1, typeof row.kpi1 === 'number' ? st.number : st.text);
        put(rr, 4, row.kpi2_text, st.text);
        put(rr, 5, row.kpi3_combo, typeof row.kpi3_combo === 'number' ? st.number : st.text);
        put(rr, 6, row.kpi3_bac, typeof row.kpi3_bac === 'number' ? st.number : st.text);
        put(rr, 7, row.note, st.text);
    });
    // Dòng Tổng
    const rTotal = data + layout.rows.length;
    put(rTotal, 0, 'Tổng', st.total_text); cells.merge(rTotal, 0, 1, 3);
    put(rTotal, 3, layout.total.kpi1, typeof layout.total.kpi1 === 'number' ? st.total_number : st.total_text);
    put(rTotal, 4, undefined, st.total_text);
    put(rTotal, 5, layout.total.kpi3_combo, typeof layout.total.kpi3_combo === 'number' ? st.total_number : st.total_text);
    put(rTotal, 6, layout.total.kpi3_bac, typeof layout.total.kpi3_bac === 'number' ? st.total_number : st.total_text);
    put(rTotal, 7, undefined, st.total_text);
    return rTotal + 1;
}

/** Vẽ CẢ 2 mục vào 1 sheet. section1/section2 có thể null (bỏ mục đó). */
function render(Cell, { section1, section2 }) {
    const wb = new Cell.Workbook();
    const st = make_styles(Cell, wb);
    const ws = wb.getWorksheets().get(0);
    ws.setName('Chỉ tiêu KPI');
    const cells = ws.getCells();
    const put = mkPut(cells);
    let r = 0;
    if (section1) r = render_section1(cells, st, put, section1, r) + 2; // chừa 2 dòng trống giữa 2 mục
    if (section2) render_section2(cells, st, put, section2, r);
    return wb;
}

/** Builder chính: gom dữ liệu kỳ (chỉ tiêu kênh + assignment NVKD) → Buffer xlsx (1 sheet). */
async function build_workbook(db, { period, _cell } = {}) {
    if (!period) {
        const e = new Error('Thiếu kỳ (period) — chọn kỳ trước khi xuất Excel');
        e.status = 400; throw e;
    }
    parse_period(period);

    // Mục I — chỉ tiêu kênh (giám đốc)
    const matrix = await channel_report.build_matrix(db, { period });
    const section1 = matrix.rows.length ? build_section1(matrix, period) : null;

    // Mục II — KPI NVKD: assignment của kỳ, LOẠI các KPI doanh số kênh (meta.channel — thuộc Mục I)
    const assignments = await db.getModel('kpi.assignment').read([['period', '=', period]]);
    const nvkd = assignments.filter((a) => !(a.meta && a.meta.channel));
    // Gắn def_code/def_object để map KPI1/2/3
    const kpiIds = [...new Set(nvkd.map((a) => a.kpi))];
    const defs = kpiIds.length
        ? await db.getModel('kpi.definition').search([['id', 'IN', kpiIds]], { fields: ['id', 'code', 'object'] }) : [];
    const defMap = {};
    for (const d of defs) defMap[d.id] = d;
    for (const a of nvkd) {
        const d = defMap[a.kpi] || {};
        a.def_code = d.code || null;
        a.def_object = d.object || null;
    }
    // Tên combo (KPI2)
    const pids = new Set();
    for (const a of nvkd) {
        if (a.meta && Array.isArray(a.meta.combos)) {
            for (const c of a.meta.combos) pids.add(Number(c.product));
        }
    }
    const nameMap = {};
    if (pids.size) {
        const prods = await db.getModel('product').search([['id', 'IN', [...pids]]], { fields: ['id', 'name', 'code'] });
        for (const p of prods) nameMap[p.id] = p.name;
    }
    const section2 = nvkd.length ? build_section2(nvkd, period, nameMap) : null;

    if (!section1 && !section2) {
        const e = new Error(`Kỳ ${period} chưa gán KPI nào (cả chỉ tiêu kênh lẫn NVKD)`);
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
    render, render_section1, render_section2, build_workbook,
};
