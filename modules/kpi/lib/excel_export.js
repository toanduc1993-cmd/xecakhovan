/**
 * lib/excel_export.js — Xuất Excel "mẫu chỉ tiêu" từ màn ③ (§6b docs/kpi-module-design.md).
 *
 * Tách 2 tầng để test được trên môi trường KHÔNG có aspose thật (macOS dev dùng
 * stub local, gói thật chỉ chạy Linux x64 — xem packages/aspose.cells.node):
 *   - build_layout(assignments, period): THUẦN, không DB/aspose — tính toàn bộ lưới
 *     (tiêu đề, header 2 tầng, dòng theo NVKD, dòng Tổng, khối ký).
 *   - render(Cell, layout): vẽ layout lên Workbook aspose (merge + style + '#,##0').
 *   - build_assignment_workbook(db, {period, saleman}): query như màn ③
 *     (kpi.assignment.read) → layout → render → Buffer xlsx.
 *
 * API aspose dùng ở đây đã đối chiếu packages/aspose.cells.node/types.d.ts
 * (Workbook/Cells.merge/createStyle/Style.setCustom/setBorder/save→Uint8Array).
 */
const kpi_eval = require('./kpi_eval');

const OP_SYMBOL = { '>=': '≥', '>': '>', '=': '=', '<=': '≤', between: 'từ–đến' };

/** Nạp aspose.cells.node; trả null nếu thiếu gói hoặc đang là stub local (macOS). */
function load_aspose() {
    let Cell;
    try {
        Cell = require('aspose.cells.node');
    } catch (e) {
        return null;
    }
    if (!Cell || Cell.__localStub || !Cell.Workbook) {
        return null;
    }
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

/** Ép số (pg numeric trả string); không phải số → giữ nguyên giá trị. */
function num(v) {
    if (v === null || v === undefined || v === '') {
        return undefined;
    }
    const n = Number(v);
    return Number.isNaN(n) ? v : n;
}

/**
 * Gom loại KPI xuất hiện trong kỳ (thứ tự id tăng — ổn định giữa các lần xuất):
 * metrics = HỢP metric của các điều kiện compare, nhãn cột = label phổ biến nhất
 * của metric + (toán tử); has_other = có điều kiện không metric (compare tổng/formula).
 */
function collect_groups(assignments) {
    const byKpi = new Map();
    for (const a of [...assignments].sort((x, y) => x.id - y.id)) {
        if (!byKpi.has(a.kpi)) {
            const unit = a.kpi_unit || '';
            byKpi.set(a.kpi, {
                kpi: a.kpi,
                label: unit ? `${a.kpi_name} (${unit})` : `${a.kpi_name}`,
                metrics: [],          // [{metric, label}] theo thứ tự xuất hiện
                label_count: {},      // metric -> {label -> {count, operator}}
                has_other: false,
            });
        }
        const g = byKpi.get(a.kpi);
        for (const c of a.conditions || []) {
            const is_metric = c.metric && (c.cond_type || 'compare') === 'compare';
            if (!is_metric) {
                g.has_other = true;
                continue;
            }
            if (!g.metrics.find((mt) => mt.metric === c.metric)) {
                g.metrics.push({ metric: c.metric, label: '' });
            }
            const counts = g.label_count[c.metric] = g.label_count[c.metric] || {};
            const label = c.label || c.metric;
            counts[label] = counts[label] || { count: 0, operator: c.operator };
            counts[label].count += 1;
        }
    }
    const groups = [...byKpi.values()].sort((x, y) => x.kpi - y.kpi);
    for (const g of groups) {
        for (const mt of g.metrics) {
            // label phổ biến nhất; hoà → label gặp trước (thứ tự chèn của object)
            const entries = Object.entries(g.label_count[mt.metric]);
            entries.sort((x, y) => y[1].count - x[1].count);
            const [label, info] = entries[0];
            mt.label = `${label} (${OP_SYMBOL[info.operator] || '≥'})`;
        }
        delete g.label_count;
    }
    return groups;
}

/** Một dòng NVKD: ô = target/ngưỡng; điều kiện không metric → chuỗi diễn giải. */
function person_cells(person, has_weight) {
    const cells = { name: person.name };
    const items = [...person.assignments].sort((x, y) => x.kpi - y.kpi);
    for (const a of items) {
        cells[`target:${a.kpi}`] = num(a.target);
        const others = [];
        for (const c of a.conditions || []) {
            const type = c.cond_type || 'compare';
            if (c.metric && type === 'compare') {
                cells[`metric:${a.kpi}:${c.metric}`] = c.operator === 'between'
                    ? `${kpi_eval.fmt(num(c.threshold))} – ${kpi_eval.fmt(num(c.threshold2))}`
                    : num(c.threshold);
            } else {
                const label = c.label || c.metric || 'Điều kiện';
                others.push(kpi_eval.describe(label, Object.assign({}, c, { cond_type: type }),
                    type === 'compare' ? (a.kpi_unit || '') : ''));
            }
        }
        if (others.length) {
            cells[`other:${a.kpi}`] = others.join('\n');
        }
    }
    if (has_weight) {
        cells.weight = items.length > 1
            ? items.map((a) => `${a.kpi_name}: ${a.weight == null ? 1 : Number(a.weight)}`).join('\n')
            : Number(items[0].weight == null ? 1 : items[0].weight);
    }
    const notes = items.map((a) => a.note).filter((s) => s && String(s).trim());
    if (notes.length) {
        cells.note = notes.join('\n');
    }
    return cells;
}

/**
 * §6b — tính lưới xuất Excel (thuần). Trả về:
 * { sheet_name, title, columns[], groups[{label,from,span}], rows[{cells}],
 *   total{colId:sum}, has_weight, sign{heading, boxes[3]} }
 */
function build_layout(assignments, period) {
    const { year, month } = parse_period(period);
    const groups_raw = collect_groups(assignments);

    const columns = [
        { id: 'stt', label: 'STT', width: 6 },
        { id: 'name', label: 'Nhân viên', width: 28 },
    ];
    const groups = [];
    for (const g of groups_raw) {
        const from = columns.length;
        columns.push({ id: `target:${g.kpi}`, label: 'Chỉ tiêu', numeric: true, width: 16 });
        for (const mt of g.metrics) {
            columns.push({ id: `metric:${g.kpi}:${mt.metric}`, label: mt.label, numeric: true, width: 16 });
        }
        if (g.has_other) {
            columns.push({ id: `other:${g.kpi}`, label: 'Điều kiện khác', width: 32 });
        }
        groups.push({ label: g.label, from, span: columns.length - from });
    }
    const has_weight = assignments.some((a) => a.weight != null && Number(a.weight) !== 1);
    if (has_weight) {
        columns.push({ id: 'weight', label: 'Trọng số', width: 20 });
    }
    columns.push({ id: 'note', label: 'Ghi chú', width: 26 });

    // Mỗi NVKD một dòng, sắp theo tên tiếng Việt
    const bySaleman = new Map();
    for (const a of assignments) {
        if (!bySaleman.has(a.saleman)) {
            bySaleman.set(a.saleman, { saleman: a.saleman, name: a.saleman_name || String(a.saleman), assignments: [] });
        }
        bySaleman.get(a.saleman).assignments.push(a);
    }
    const people = [...bySaleman.values()]
        .sort((x, y) => String(x.name).localeCompare(String(y.name), 'vi') || x.saleman - y.saleman);
    const rows = people.map((p, i) => ({ cells: Object.assign({ stt: i + 1 }, person_cells(p, has_weight)) }));

    // Dòng Tổng: cộng các ô SỐ của cột numeric (giá trị between dạng chuỗi bỏ qua)
    const total = {};
    for (const col of columns) {
        if (!col.numeric) {
            continue;
        }
        let sum = 0, has = false;
        for (const r of rows) {
            const v = r.cells[col.id];
            if (typeof v === 'number') {
                sum += v;
                has = true;
            }
        }
        if (has) {
            total[col.id] = sum;
        }
    }

    return {
        sheet_name: `Chỉ tiêu ${month}-${year}`,
        title: `CHỈ TIÊU KPI NHÂN VIÊN KINH DOANH THÁNG ${month}/${year}`,
        columns,
        groups,
        rows,
        total,
        has_weight,
        sign: { heading: 'Đề xuất & phê duyệt bởi', boxes: ['Người lập', 'Quản lý duyệt', 'Phòng ban phối hợp'] },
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
    const title = wb.createStyle();
    title.getFont().setIsBold(true);
    title.getFont().setSize(14);
    title.setHorizontalAlignment(TextAlignmentType.Center);
    title.setVerticalAlignment(TextAlignmentType.Center);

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

    const total_text = bordered(wb.createStyle());
    total_text.getFont().setIsBold(true);
    total_text.setHorizontalAlignment(TextAlignmentType.Center);
    total_text.setVerticalAlignment(TextAlignmentType.Center);

    const total_number = bordered(wb.createStyle());
    total_number.getFont().setIsBold(true);
    total_number.setCustom('#,##0');
    total_number.setVerticalAlignment(TextAlignmentType.Center);

    const sign = wb.createStyle();
    sign.getFont().setIsBold(true);
    sign.setHorizontalAlignment(TextAlignmentType.Center);
    return { title, header, text, number, total_text, total_number, sign };
}

/**
 * Các builder khối — kiến trúc LẮP GHÉP KHỐI theo §6b ("Yêu cầu kiến trúc cho
 * builder"): mỗi khối nhận (ctx, startRow, layout) và TRẢ VỀ row kế tiếp, để
 * phase sau chèn khối "Phần I — chỉ tiêu khu vực/kênh" lên trên mà không sửa
 * khối cũ. ctx = { cells, st (styles), put, ncols }.
 */

/** Khối tiêu đề: 1 dòng merge toàn bảng. */
function render_title(ctx, startRow, layout) {
    ctx.put(startRow, 0, layout.title, ctx.st.title);
    ctx.cells.merge(startRow, 0, 1, ctx.ncols);
    ctx.cells.setRowHeight(startRow, 26);
    return startRow + 1;
}

/** Khối "Phần II — KPI từng người": header 2 tầng + mỗi NVKD 1 dòng + dòng Tổng. */
function render_assignment_table(ctx, startRow, layout) {
    const { cells, st, put } = ctx;
    const r_head1 = startRow, r_head2 = startRow + 1, r_data = startRow + 2;

    // Header 2 tầng: style + nhãn trước, merge sau
    const in_group = (c) => layout.groups.some((g) => c >= g.from && c < g.from + g.span);
    layout.columns.forEach((col, c) => {
        put(r_head1, c, in_group(c) ? undefined : col.label, st.header);
        put(r_head2, c, in_group(c) ? col.label : undefined, st.header);
        cells.setColumnWidth(c, col.width || 14);
        if (!in_group(c)) {
            cells.merge(r_head1, c, 2, 1); // cột cố định: merge dọc 2 tầng
        }
    });
    for (const g of layout.groups) {
        put(r_head1, g.from, g.label, st.header);
        if (g.span > 1) {
            cells.merge(r_head1, g.from, 1, g.span); // tầng 1: tên loại KPI merge ngang
        }
    }

    // Dòng dữ liệu — cột số giữ kiểu number, format '#,##0' (cột chữ như Trọng số
    // gộp/Ghi chú dùng style text dù giá trị đơn lẻ là number, tránh ép làm tròn)
    layout.rows.forEach((row, i) => {
        layout.columns.forEach((col, c) => {
            const v = row.cells[col.id];
            put(r_data + i, c, v, col.numeric && typeof v === 'number' ? st.number : st.text);
        });
    });

    // Dòng Tổng
    const r_total = r_data + layout.rows.length;
    layout.columns.forEach((col, c) => {
        const v = layout.total[col.id];
        put(r_total, c, c === 0 ? 'Tổng' : v, typeof v === 'number' ? st.total_number : st.total_text);
    });
    cells.merge(r_total, 0, 1, 2);
    return r_total + 1;
}

/** Khối ký cuối sheet: heading merge toàn bảng + 3 cột ký (text tĩnh, tự điền khi in). */
function render_sign_block(ctx, startRow, layout) {
    const { cells, st, put, ncols } = ctx;
    put(startRow, 0, layout.sign.heading, st.sign);
    cells.merge(startRow, 0, 1, ncols);
    layout.sign.boxes.forEach((box, i) => {
        const from = Math.round(i * ncols / 3);
        const span = Math.round((i + 1) * ncols / 3) - from;
        put(startRow + 1, from, box, st.sign);
        if (span > 1) {
            cells.merge(startRow + 1, from, 1, span);
        }
    });
    return startRow + 2;
}

/** Vẽ layout lên Workbook aspose. Cell = module aspose (hoặc fake cùng API trong test). */
function render(Cell, layout) {
    const wb = new Cell.Workbook();
    const ws = wb.getWorksheets().get(0);
    ws.setName(layout.sheet_name);
    const cells = ws.getCells();
    const st = make_styles(Cell, wb);
    const ctx = {
        cells,
        st,
        ncols: layout.columns.length,
        put(r, c, v, style) {
            const cell = cells.get(r, c);
            if (v !== undefined && v !== null && v !== '') {
                cell.putValue(v);
            }
            cell.setStyle(style);
        },
    };
    let r = 0;
    r = render_title(ctx, r, layout);
    r = render_assignment_table(ctx, r, layout);
    render_sign_block(ctx, r + 2, layout); // 2 dòng trống trước khối ký
    return wb;
}

/**
 * §6b — builder chính: query đúng dữ liệu màn ③ (kpi.assignment.read kèm
 * conditions + tên hiển thị, KHÔNG thêm bảng) → Buffer xlsx.
 * opts._cell: chỉ dùng cho test (tiêm fake aspose).
 */
async function build_assignment_workbook(db, { period, saleman, _cell } = {}) {
    if (!period) {
        const e = new Error('Thiếu kỳ (period) — chọn kỳ trước khi xuất Excel');
        e.status = 400;
        throw e;
    }
    parse_period(period);
    const Cell = _cell || load_aspose();
    if (!Cell) {
        const e = new Error('Xuất Excel cần thư viện aspose.cells.node — gói thật chỉ chạy trên Linux x64 (máy dev dùng stub). Vui lòng chạy trên server.');
        e.status = 501;
        throw e;
    }
    const domains = [['period', '=', period]];
    if (saleman !== undefined && saleman !== null && saleman !== '') {
        const sid = Number(saleman);
        if (Number.isNaN(sid)) {
            const e = new Error('Nhân viên (saleman) không hợp lệ');
            e.status = 400;
            throw e;
        }
        domains.push(['saleman', '=', sid]);
    }
    const assignments = await db.getModel('kpi.assignment').read(domains);
    if (!assignments.length) {
        const e = new Error(`Kỳ ${period} chưa có KPI nào được gán${saleman ? ' cho nhân viên đã chọn' : ''}`);
        e.status = 400;
        throw e;
    }
    const wb = render(Cell, build_layout(assignments, period));
    return Buffer.from(wb.save(Cell.SaveFormat.Xlsx));
}

module.exports = { load_aspose, build_layout, render, build_assignment_workbook };
