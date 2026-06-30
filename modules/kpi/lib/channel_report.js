/**
 * lib/channel_report.js — Báo cáo CHỈ TIÊU "Doanh số kênh theo nhóm thành viên".
 *
 * Ma trận: mỗi giám đốc (assignment KPI object='channel_revenue') × nhóm thành viên × loại hàng.
 * - Nhóm thành viên = breakdown customer_group của chỉ tiêu kênh (kpi.channel.target) tham chiếu.
 * - Mỗi nhóm: Tổng cộng = amount nhóm; G20 = amount × tỉ lệ oem; Phân phối = amount × tỉ lệ khac.
 * - Cột "TỔNG CÁC NHÓM" = tổng chỉ tiêu kênh × tỉ lệ.
 *
 * CHỈ phần CHỈ TIÊU (target) — suy hoàn toàn từ cấu hình chỉ tiêu kênh, KHÔNG cần dữ liệu thực đạt.
 * Dùng chung web (build_matrix) lẫn Excel (build_layout/render/build_workbook).
 */
const { load_aspose } = require('./excel_export');
const results = require('./results');

function parse_period(period) {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(period || ''));
    if (!m) {
        const e = new Error(`Kỳ "${period || ''}" không hợp lệ (định dạng YYYY-MM)`);
        e.status = 400;
        throw e;
    }
    return { year: m[1], month: m[2] };
}

function num(v) {
    if (v === null || v === undefined || v === '') {
        return undefined;
    }
    const n = Number(v);
    return Number.isNaN(n) ? v : n;
}

/** Gom dữ liệu ma trận chỉ tiêu theo nhóm thành viên cho 1 kỳ. */
async function build_matrix(db, { period }) {
    if (!period) {
        throw new Error('Thiếu kỳ (period)');
    }
    const assignments = (await results.collect(db, { period }))
        .filter((a) => a.definition && a.definition.object === 'channel_revenue');
    const KCT = db.getModel('kpi.channel.target');
    const groupOrder = [];
    const groupName = {};
    const rows = [];
    for (const a of assignments) {
        const cfg = a.meta && a.meta.channel;
        if (!cfg || !cfg.target_id) {
            continue;
        }
        const ct = (await KCT.read([['id', '=', cfg.target_id]]))[0];
        if (!ct) {
            continue;
        }
        const rOem = Number(cfg.ratio && cfg.ratio.oem) || 0;
        const rKhac = Number(cfg.ratio && cfg.ratio.khac) || 0;
        const total = Number(ct.amount) || 0;
        const byGroup = {};
        const detail = (ct.detail && ct.detail.customer_group) || [];
        for (const d of detail) {
            const gid = d.customer_group;
            if (gid == null) {
                continue;
            }
            if (!(gid in groupName)) {
                groupName[gid] = d.customer_group_name || ('Nhóm ' + gid);
                groupOrder.push(gid);
            }
            const amt = Number(d.amount) || 0;
            byGroup[gid] = { tong: amt, g20: (amt * rOem) / 100, khac: (amt * rKhac) / 100 };
        }
        rows.push({
            saleman: a.saleman,
            saleman_name: a.saleman_name,
            ratio: { oem: rOem, khac: rKhac },
            total: { tong: total, g20: (total * rOem) / 100, khac: (total * rKhac) / 100 },
            byGroup,
        });
    }
    const groups = groupOrder.map((id) => ({ id, name: groupName[id] }));
    const oems = [...new Set(rows.map((r) => r.ratio.oem))];
    const ratio = rows.length
        ? { oem: rows[0].ratio.oem, khac: rows[0].ratio.khac, uniform: oems.length === 1 }
        : { oem: 20, khac: 80, uniform: true };
    return { period, groups, rows, ratio };
}

/**
 * Lưới Excel (thuần). Header 3 tầng: tiêu đề kỳ (merge toàn cột nhóm) → tên nhóm thành viên
 * (merge 3 cột) → Tổng cộng/G20/Phân phối. Cột cố định (STT/Khu vực/Nhân viên/Chức vụ) merge dọc.
 */
function build_layout(matrix, period) {
    const { year, month } = parse_period(period);
    const oemNote = matrix.ratio.uniform
        ? `HÀNG G20\n(không thấp hơn ${matrix.ratio.oem}% chỉ tiêu tổng tháng)`
        : 'HÀNG G20';
    const khacNote = matrix.ratio.uniform
        ? `HÀNG PHÂN PHỐI\n(không thấp hơn ${matrix.ratio.khac}% chỉ tiêu tổng tháng)`
        : 'HÀNG PHÂN PHỐI';

    const fixed = [
        { id: 'stt', label: 'STT', width: 6 },
        { id: 'region', label: 'Khu vực', width: 14 },
        { id: 'name', label: 'Nhân viên', width: 24 },
        { id: 'position', label: 'Chức vụ', width: 18 },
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
        const cells = { stt: i + 1, region: '', name: r.saleman_name || String(r.saleman), position: '' };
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
        sheet_name: `Chỉ tiêu kênh ${month}-${year}`,
        section_title: 'I. CHỈ TIÊU DOANH SỐ THEO NHÓM THÀNH VIÊN',
        header_title: `CHỈ TIÊU THÁNG ${month}/${year}\n(VNĐ, tính theo số kế toán thực thu)`,
        columns,
        fixed_count: fixed.length,
        group_headers,
        rows,
    };
}

function make_styles(Cell, wb) {
    const { TextAlignmentType, BorderType, CellBorderType, Color } = Cell;
    const bordered = (style) => {
        for (const bt of [BorderType.TopBorder, BorderType.BottomBorder, BorderType.LeftBorder, BorderType.RightBorder]) {
            style.setBorder(bt, CellBorderType.Thin, Color.Black);
        }
        return style;
    };
    const section = wb.createStyle();
    section.getFont().setIsBold(true);
    section.getFont().setSize(12);

    const header = bordered(wb.createStyle());
    header.getFont().setIsBold(true);
    header.setHorizontalAlignment(TextAlignmentType.Center);
    header.setVerticalAlignment(TextAlignmentType.Center);
    header.setIsTextWrapped(true);

    const text = bordered(wb.createStyle());
    text.setVerticalAlignment(TextAlignmentType.Center);
    text.setIsTextWrapped(true);

    const number = bordered(wb.createStyle());
    number.setCustom('#,##0');
    number.setVerticalAlignment(TextAlignmentType.Center);
    return { section, header, text, number };
}

/** Vẽ layout lên Workbook aspose (Cell = module aspose hoặc fake cùng API trong test). */
function render(Cell, layout) {
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName(layout.sheet_name);
    const cells = ws.getCells();
    const st = make_styles(Cell, wb);
    const ncols = layout.columns.length;
    const fc = layout.fixed_count;
    const put = (r, c, v, style) => {
        const cell = cells.get(r, c);
        if (v !== undefined && v !== null && v !== '') {
            cell.putValue(v);
        }
        cell.setStyle(style);
    };

    // Row 0: tiêu đề mục (trái, đậm) merge toàn bảng
    put(0, 0, layout.section_title, st.section);
    cells.merge(0, 0, 1, ncols);

    // Row 1: cột cố định merge dọc 3 tầng; tiêu đề kỳ merge toàn cột nhóm
    layout.columns.forEach((col, c) => {
        cells.setColumnWidth(c, col.width || 14);
        if (c < fc) {
            put(1, c, col.label, st.header);
            cells.merge(1, c, 3, 1);
        }
    });
    put(1, fc, layout.header_title, st.header);
    cells.merge(1, fc, 1, ncols - fc);

    // Row 2: tên nhóm (merge 3 cột)
    for (const gh of layout.group_headers) {
        put(2, gh.from, gh.label, st.header);
        cells.merge(2, gh.from, 1, gh.span);
    }
    // Row 3: nhãn con Tổng cộng/G20/Phân phối
    for (let c = fc; c < ncols; c++) {
        put(3, c, layout.columns[c].label, st.header);
    }
    cells.setRowHeight(3, 42);

    // Dữ liệu từ row 4
    layout.rows.forEach((row, i) => {
        layout.columns.forEach((col, c) => {
            const v = row.cells[col.id];
            put(4 + i, c, v, col.numeric && typeof v === 'number' ? st.number : st.text);
        });
    });
    return wb;
}

/** Builder chính: query ma trận kỳ → Buffer xlsx. opts._cell chỉ dùng test. */
async function build_workbook(db, { period, _cell } = {}) {
    if (!period) {
        const e = new Error('Thiếu kỳ (period) — chọn kỳ trước khi xuất Excel');
        e.status = 400;
        throw e;
    }
    parse_period(period);
    const matrix = await build_matrix(db, { period });
    if (!matrix.rows.length) {
        const e = new Error(`Kỳ ${period} chưa có KPI "Doanh số kênh" nào được gán`);
        e.status = 400;
        throw e;
    }
    const Cell = _cell || load_aspose();
    if (!Cell) {
        const e = new Error('Xuất Excel cần thư viện aspose.cells.node — gói thật chỉ chạy trên Linux x64 (máy dev dùng stub). Vui lòng chạy trên server.');
        e.status = 501;
        throw e;
    }
    const wb = render(Cell, build_layout(matrix, period));
    return Buffer.from(wb.save(Cell.SaveFormat.Xlsx));
}

module.exports = { build_matrix, build_layout, render, build_workbook, load_aspose };
