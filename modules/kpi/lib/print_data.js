/**
 * lib/print_data.js — DỰNG DỮ LIỆU cho hai Mẫu In KPI ("Chỉ tiêu KPI" và "Kết quả KPI").
 *
 * Vì sao tách riêng: hai mẫu in trước đây dựng layout bằng CODE (combined_report/results_report)
 * nên hard-code đúng 3 loại KPI — thêm loại mới là phải sửa code, đổi tiêu đề cũng phải sửa code.
 * Nay đi theo cơ chế Mẫu In chuẩn của hệ thống (res.printable): file .xlsx do người dùng tự thiết
 * kế + bảng ánh xạ ô → trường. Module KPI chỉ còn nhiệm vụ TRẢ DỮ LIỆU PHẲNG, không quyết layout.
 *
 * Hình dạng dữ liệu (mọi trường đều map được bằng đường dẫn có dấu chấm trong definition):
 *   { title, period_label, month, year, owner_name, from_label, to_label,
 *     gdkd: [row], gsbh: [row], nvbh: [row], rows: [row],   // rows = cả ba, dùng khi mẫu không tách khối
 *     total_gdkd: row_totals, total_gsbh, total_nvbh }
 *
 * Mỗi `row` = MỘT NHÂN SỰ (không phải một KPI) — đúng hình dạng bảng của nghiệp vụ: dòng là người,
 * cột là KPI. Các KPI nằm trong row dưới dạng khoá theo MÃ loại KPI:
 *   row.NHOM3_REVENUE = { ct, td, dt, pct, ratio, unit, name, lines: { combo: {...}, ... } }
 *     ct    = chỉ tiêu (target)
 *     td    = thực đạt — với KPI doanh số là THỰC THU kế toán (mẫu số tính %)
 *     dt    = doanh số sau chiết khấu (gồm VAT); null với KPI không phải doanh số
 *     pct   = % đạt dạng 0..100 (ô Excel định dạng số)
 *     ratio = pct/100 — dùng cho ô Excel định dạng phần trăm (mẫu của nghiệp vụ đang dùng dạng này)
 * Nhờ khoá theo mã KPI, THÊM LOẠI KPI MỚI chỉ cần thêm cột trong file mẫu + một dòng ánh xạ,
 * KHÔNG phải sửa code ở đây.
 *
 * Nhiều bản gán cùng một loại KPI cho cùng một người (khác chủ hàng) → CỘNG DỒN ct/td/dt,
 * pct tính lại trên tổng. Lọc chủ hàng ở tham số `owner` vẫn áp trước đó như màn Kết quả.
 */
const results = require('./results');
const roles = require('./roles');

/** Chức vụ in ra file — theo mẫu nghiệp vụ đang dùng (GĐDA / GSBH / NVBH). */
const POSITION_LABEL = { GDKD: 'GĐDA', GSBH: 'GSBH', NVKD: 'NVBH' };

function parse_period(period) {
    const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(period || ''));
    if (!m) {
        const e = new Error(`Kỳ "${period || ''}" không hợp lệ (định dạng YYYY-MM)`);
        e.status = 400;
        throw e;
    }
    return { year: m[1], month: m[2] };
}

/** Ép số; rỗng/không phải số → null (ô để trống, KHÔNG hoá 0 — 0 và "chưa có số" khác nhau). */
function numv(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
}

function pct_of(td, ct) {
    return (typeof ct === 'number' && ct > 0 && typeof td === 'number')
        ? Math.round((td / ct) * 1000) / 10 : null;
}

/** Cộng dồn hai giá trị, giữ null nếu CẢ HAI đều null (null + số = số). */
function add(a, b) {
    if (a == null && b == null) return null;
    return (Number(a) || 0) + (Number(b) || 0);
}

/** Bọc một ô KPI: bổ sung pct/ratio từ ct/td (không tin pct sẵn có — sau khi cộng dồn phải tính lại). */
function seal(cell) {
    const pct = pct_of(cell.td, cell.ct);
    return Object.assign(cell, { pct, ratio: pct == null ? null : Math.round(pct * 10) / 1000 });
}

/** lines dạng MẢNG (breakdown combo / loại hàng / thành phần kênh GĐ) → OBJECT khoá theo key. */
function lines_object(lines) {
    const out = {};
    for (const ln of (lines || [])) {
        const key = String(ln.key || '').replace(/^[a-z_]+:/, ''); // 'combo:101' → '101'
        if (!key) continue;
        out[key] = seal({
            ct: numv(ln.target), td: numv(ln.actual), dt: numv(ln.revenue), label: ln.label || '',
        });
    }
    return out;
}

/** Gộp một dòng by_saleman vào ô KPI tương ứng của người đó (cộng dồn khi có nhiều bản gán). */
function merge_kpi(row, r) {
    const code = r.code || `KPI_${r.kpi}`;
    const cur = row[code];
    const cell = {
        ct: numv(r.target), td: numv(r.actual_value), dt: numv(r.revenue),
        unit: r.unit || '', name: r.kpi_name || '', lines: lines_object(r.lines),
    };
    row[code] = seal(cur
        ? { ct: add(cur.ct, cell.ct), td: add(cur.td, cell.td), dt: add(cur.dt, cell.dt),
            unit: cur.unit || cell.unit, name: cur.name || cell.name,
            lines: Object.assign({}, cur.lines, cell.lines) }
        : cell);
}

/** Dòng "Tổng cộng" của một khối: cộng theo từng mã KPI, % tính lại trên tổng. */
function totals_of(rows) {
    const out = { name: 'Tổng cộng', position: '', stt: null };
    for (const row of rows) {
        for (const code of Object.keys(row)) {
            const cell = row[code];
            if (!cell || typeof cell !== 'object' || !('ct' in cell)) continue;
            const cur = out[code];
            out[code] = cur
                ? { ct: add(cur.ct, cell.ct), td: add(cur.td, cell.td), dt: add(cur.dt, cell.dt), unit: cell.unit, name: cell.name }
                : { ct: cell.ct, td: cell.td, dt: cell.dt, unit: cell.unit, name: cell.name };
        }
    }
    for (const code of Object.keys(out)) {
        if (out[code] && typeof out[code] === 'object' && 'ct' in out[code]) {
            seal(out[code]);
        }
    }
    return out;
}

/**
 * Số điện thoại NVKD cho cột "Tên - SĐT" của mẫu (nghiệp vụ dùng cột này để đối chiếu với báo cáo
 * bán hàng — báo cáo hiển thị nhân viên dạng "Tên - SĐT"). Nguồn: res_party.mobile qua user.party_id.
 * Lỗi/thiếu nguồn → trả rỗng, KHÔNG làm hỏng cả file in vì một cột phụ.
 */
async function load_phones(db, salemanIds) {
    const ids = [...new Set((salemanIds || []).filter((v) => v != null))];
    if (!db || !ids.length) {
        return {};
    }
    try {
        const users = await db.getModel('user').search([['id', 'IN', ids]], { fields: ['id', 'party_id'] });
        const partyIds = users.map((u) => u.party_id).filter(Boolean);
        if (!partyIds.length) {
            return {};
        }
        const parties = await db.getModel('res.party').search([['id', 'IN', partyIds]], { fields: ['id', 'mobile'] });
        const mobileByParty = {};
        for (const p of parties) {
            mobileByParty[p.id] = p.mobile || '';
        }
        const out = {};
        for (const u of users) {
            out[u.id] = mobileByParty[u.party_id] || '';
        }
        return out;
    } catch (e) {
        return {};
    }
}

/**
 * Dựng dữ liệu in cho một kỳ. `rows_in` cho phép test truyền thẳng kết quả by_saleman.
 * from/to = cửa sổ ngày đang xem trên màn Kết quả (mặc định trọn tháng); owner = lọc chủ hàng.
 */
async function build(db, { period, from, to, owner, owner_name, rows_in }) {
    const { year, month } = parse_period(period);
    const data = rows_in ? { rows: rows_in } : await results.by_saleman(db, { period, from, to, owner });
    const byPerson = new Map();
    for (const r of (data.rows || [])) {
        if (!byPerson.has(r.saleman)) {
            byPerson.set(r.saleman, {
                saleman: r.saleman,
                name: r.saleman_name || String(r.saleman),
                name_phone: r.saleman_name || String(r.saleman),
                role: r.role || 'NVKD',
                position: POSITION_LABEL[r.role || 'NVKD'] || 'NVBH',
                position_full: roles.POSITION[r.role || 'NVKD'] || '',
                region: owner_name || r.owner_name || '',
                note: '',
            });
        }
        merge_kpi(byPerson.get(r.saleman), r);
    }
    const phones = await load_phones(db, [...byPerson.keys()]);
    for (const p of byPerson.values()) {
        const phone = phones[p.saleman];
        p.phone = phone || '';
        p.name_phone = phone ? `${p.name} - ${phone}` : p.name;
    }
    const all = [...byPerson.values()]
        .sort((x, y) => ((roles.ORDER[x.role] != null ? roles.ORDER[x.role] : 9) - (roles.ORDER[y.role] != null ? roles.ORDER[y.role] : 9))
            || String(x.name).localeCompare(String(y.name), 'vi'));
    const pick = (role) => {
        const list = all.filter((p) => p.role === role);
        list.forEach((p, i) => { p.stt = i + 1; });
        return list;
    };
    const gdkd = pick('GDKD');
    const gsbh = pick('GSBH');
    const nvbh = pick('NVKD');
    all.forEach((p, i) => { p.stt_all = i + 1; });
    const area = owner_name ? String(owner_name).replace(/^BTNET\s*/i, '').trim() : '';
    return {
        // Hai mẫu dùng tiêu đề khác nhau (mẫu chỉ tiêu gộp cả dòng "Khu vực" vào ô tiêu đề).
        title: `TỔNG HỢP KPI KÊNH BTNET${area ? ' - ' + area.toUpperCase() : ''}`,
        title_targets: `CHỈ TIÊU BÁN HÀNG KÊNH BTNET THÁNG ${month}/${year}${area ? '\nKhu vực ' + area : ''}`,
        period_label: `${month}/${year}`,
        period, month, year,
        owner_name: owner_name || '',
        from_label: from || `01/${month}/${year}`,
        to_label: to || '',
        gdkd, gsbh, nvbh, rows: all,
        total_gdkd: totals_of(gdkd),
        total_gsbh: totals_of(gsbh),
        total_nvbh: totals_of(nvbh),
    };
}

module.exports = { build, totals_of, lines_object, POSITION_LABEL };
