const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

const SOURCES = ['auto', 'manual'];

/**
 * Loại hàng hợp lệ của bảng "Doanh số theo loại hàng", theo `kpi.definition.object`.
 * 4 rổ cũ (revenue_collected) trộn hai chiều phân loại nên ngưng dùng; hai cặp mới mỗi cặp chia
 * trọn số tiền thu. Object không nằm trong bảng này thì không kiểm key (giữ tương thích).
 */
const REVENUE_LINE_KEYS = {
    revenue_collected: ['combo', 'bac_thang', 'oem', 'khac'],
    revenue_pair1: ['combo', 'bac_thang', 'chua_phan_loai'],
    revenue_pair2: ['g20', 'phan_phoi', 'chua_phan_loai'],
};

/**
 * kpi.assignment — Gán KPI cho NVKD theo kỳ (§3.2, §4 docs/kpi-module-design.md).
 * `saleman` → model 'user' (bảng account, như rt.route.assignment). UNIQUE
 * (saleman, kpi, period) do migration enforce.
 *
 * Sau khi rút gọn KPI NVKD: bỏ weight/logic/eval_method/grade_scale + điều kiện đạt
 * (đánh giá chỉ còn % đạt). Thêm `source` (nguồn thực đạt theo kỳ: manual|auto) —
 * cùng một loại KPI có thể nhập tay kỳ này, tự động kỳ khác. Mặc định lấy từ
 * definition.source khi gán không chỉ định.
 */
class KpiAssignment extends Model {
    constructor(db) {
        super('kpi_assignment', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            kpi: { datatype: DATATYPES.INTEGER, required, label: 'Loại KPI', relationship: { model: 'kpi.definition' } },
            period: { datatype: DATATYPES.SHORT_STRING, required, label: 'Kỳ' },
            target: { datatype: DATATYPES.MONEY_VND, required, label: 'Chỉ tiêu' },
            // Chủ hàng gán cho bản KPI này. NULL = "Tất cả chủ hàng" (không phân biệt).
            // Thực đạt sẽ lọc theo chủ hàng này (sale_order.owner / collection.owner).
            owner: { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            source: { datatype: DATATYPES.SHORT_STRING, label: 'Nguồn thực đạt' },
            note: { datatype: DATATYPES.STRING_LONG, label: 'Ghi chú' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            // App Đi tuyến: sale (quyền rt_mobile) xem KPI của chính mình.
            my_scorecard: 'rt_mobile',
            // Mẫu in — gọi qua print_post; trả DỮ LIỆU để hệ thống đổ vào file mẫu.
            print_overview: auth.VIEW.id,
            print_results: auth.VIEW.id,
            // Bản dự phòng dựng workbook bằng code (không seed vào Mẫu In).
            print_overview_code: auth.VIEW.id,
            print_results_code: auth.VIEW.id,
        };
    }

    /**
     * Mẫu in "Tổng hợp KPI đã gán" — TRẢ DỮ LIỆU (object), layout do file mẫu + bảng ánh xạ ở
     * System Settings → Mẫu In quyết định (đổi 2026-08-10; trước đây dựng workbook bằng code nên
     * hard-code đúng 3 loại KPI). Xem lib/print_data.js để biết danh sách trường.
     */
    async print_overview(args) {
        const a = args || {};
        if (!a.period) {
            throw new Error('Thiếu kỳ (period)');
        }
        return require('../lib/print_data').build(this.db, {
            period: a.period, owner: a.owner, owner_name: await this._owner_label(a.owner),
        });
    }

    /** Mẫu in "Kết quả KPI" — cùng dữ liệu với print_overview, khác ở file mẫu (mỗi KPI thêm cột
     *  Thực đạt + % hoàn thành). Theo kỳ + khoảng ngày đang xem + chủ hàng. */
    async print_results(args) {
        const a = args || {};
        if (!a.period) {
            throw new Error('Thiếu kỳ (period)');
        }
        return require('../lib/print_data').build(this.db, {
            period: a.period, from: a.from, to: a.to, owner: a.owner, owner_name: await this._owner_label(a.owner),
        });
    }

    /** Tên chủ hàng cho tiêu đề file in (lọc "Tất cả chủ hàng" → chuỗi rỗng). */
    async _owner_label(owner) {
        if (owner == null || owner === '') {
            return '';
        }
        const st = await this.db.getModel('wh.storer').first([['id', '=', Number(owner)]], { fields: ['id', 'name'] });
        return (st && st.name) || '';
    }

    /**
     * BẢN DỰ PHÒNG của hai mẫu in cũ (dựng workbook bằng code). Giữ lại để còn đường lùi nếu mẫu
     * theo template gặp trục trặc trên server; KHÔNG được seed vào Mẫu In. Gọi tay qua print_post
     * với method này. Xoá sau khi mẫu template chạy ổn định trên prod.
     */
    async print_overview_code(args) {
        const a = args || {};
        if (!a.period) {
            throw new Error('Thiếu kỳ (period)');
        }
        return require('../lib/combined_report').build_workbook(this.db, { period: a.period });
    }

    /** Bản dự phòng của mẫu "Kết quả KPI" — xem chú thích print_overview_code. */
    async print_results_code(args) {
        const a = args || {};
        if (!a.period) {
            throw new Error('Thiếu kỳ (period)');
        }
        return require('../lib/results_report').build_workbook(this.db, { period: a.period, from: a.from, to: a.to, owner: a.owner });
    }

    /**
     * App Đi tuyến — KPI của sale ĐANG ĐĂNG NHẬP cho 1 kỳ (thay phần K1-K5 hardcode).
     * saleman = this.user.id (sale tự xem mình). Trả chỉ tiêu + thực đạt (live) + % + breakdown.
     * Gọi: POST /api/v1/kpi.assignment/my_scorecard  body {"args":[{"period":"YYYY-MM"}]}.
     */
    async my_scorecard(args) {
        const a = args || {};
        if (!a.period) {
            throw new Error('Thiếu kỳ (period)');
        }
        if (!this.user || !this.user.id) {
            throw new Error('Chưa xác định tài khoản đăng nhập');
        }
        const results = require('../lib/results');
        return results.saleman_scorecard(this.db, {
            period: a.period, from: a.from, to: a.to, saleman: this.user.id,
            // App kéo-để-làm-mới gửi refresh:true; mặc định dùng cache ngắn cho mở màn tức thì.
            cache: true,
            refresh: !!a.refresh,
        });
    }

    /**
     * §4 — ghi assignment. Nguồn thực đạt: nếu không chỉ định → mặc định theo
     * definition.source của loại KPI (hoặc 'manual'); validate ∈ {manual, auto}.
     */
    async write(args, opts) {
        // Chủ hàng rỗng (chuỗi rỗng / 0) → NULL = "Tất cả chủ hàng" (không phân biệt).
        if (args.owner === '' || args.owner === 0 || args.owner === '0') {
            args.owner = null;
        }
        if (!args.source) {
            let def_source = null;
            if (args.kpi) {
                const def = await this.db.getModel('kpi.definition').first([['id', '=', args.kpi]], { fields: ['id', 'source'] });
                def_source = def && def.source;
            }
            args.source = def_source || 'manual';
        }
        if (!SOURCES.includes(args.source)) {
            throw new Error(`Nguồn thực đạt "${args.source}" không hợp lệ (auto | manual)`);
        }
        // Cấu hình riêng theo loại KPI lưu ở meta; chỉ tiêu tổng = tổng cấu hình con.
        // Combo có 3 chế độ (meta.combo_mode):
        //   'per_combo' = số lượng TỪNG combo (chỉ tiêu = tổng các qty);
        //   'total'     = TỔNG số lượng cả danh sách đã chọn (chỉ tiêu = meta.combo_total);
        //   'all'       = TẤT CẢ combo (cứ là combo là tính), KHÔNG cần danh sách
        //                 (chỉ tiêu = meta.combo_total; combos để rỗng).
        if (args.meta && (args.meta.combo_mode || Array.isArray(args.meta.combos))) {
            const raw = args.meta.combo_mode;
            const mode = raw === 'all' ? 'all' : (raw === 'total' ? 'total' : 'per_combo');
            args.meta.combo_mode = mode;
            if (mode === 'all') {
                const t = Number(args.meta.combo_total);
                if (!(t > 0)) {
                    throw new Error('Tổng số lượng combo phải > 0');
                }
                args.meta.combo_total = t;
                args.meta.combos = [];
                args.target = t;
            } else {
                if (!Array.isArray(args.meta.combos) || !args.meta.combos.length) {
                    throw new Error('Cần chọn ít nhất 1 combo trọng điểm');
                }
                const seen = new Set();
                for (const c of args.meta.combos) {
                    if (!c || !c.product) {
                        throw new Error('Cấu hình combo không hợp lệ (cần chọn combo)');
                    }
                    const pid = Number(c.product);
                    if (seen.has(pid)) {
                        throw new Error('Combo bị trùng trong danh sách');
                    }
                    seen.add(pid);
                    if (mode === 'per_combo' && !(Number(c.qty) > 0)) {
                        throw new Error('Cấu hình combo không hợp lệ (số lượng từng combo phải > 0)');
                    }
                }
                if (mode === 'total') {
                    const t = Number(args.meta.combo_total);
                    if (!(t > 0)) {
                        throw new Error('Tổng số lượng combo phải > 0');
                    }
                    args.meta.combo_total = t;
                    args.target = t;
                } else {
                    args.target = args.meta.combos.reduce((s, c) => s + Number(c.qty), 0);
                }
            }
        }
        if (args.meta && Array.isArray(args.meta.revenue_lines)) {
            // Key phải thuộc đúng loại KPI: chỉ tiêu cộng TẤT CẢ dòng, còn thực đạt chỉ tính dòng
            // có key hợp lệ — lọt key lạ (vd gán key cặp 1 cho KPI cặp 2) sẽ ra % sai mà không
            // báo lỗi gì. Chặn ngay lúc lưu.
            const objRow = args.kpi
                ? await this.db.getModel('kpi.definition').first([['id', '=', args.kpi]], { fields: ['id', 'object'] })
                : null;
            const allowed = REVENUE_LINE_KEYS[objRow && objRow.object];
            let sum = 0;
            for (const l of args.meta.revenue_lines) {
                if (!l || !l.key || !(Number(l.target) >= 0)) {
                    throw new Error('Cấu hình doanh số theo loại hàng không hợp lệ (cần chọn loại hàng và chỉ tiêu ≥ 0)');
                }
                if (allowed && !allowed.includes(l.key)) {
                    throw new Error(`Loại hàng "${l.key}" không thuộc loại KPI đang gán (hợp lệ: ${allowed.join(', ')})`);
                }
                sum += Number(l.target) || 0;
            }
            args.target = sum;
        }
        const written = await this._write(args, opts);
        // Đổi chỉ tiêu/cấu hình là đổi % ở màn Kết quả và trên App — xoá cache kỳ liên quan
        // để người vừa sửa không phải chờ hết TTL mới thấy. require trong hàm: results cũng
        // require ngược model này, để ở đầu file sẽ vòng lặp phụ thuộc.
        if (args.period) {
            await require('../lib/results').invalidate(this.db, args.period);
        }
        return written;
    }

    /**
     * §4 — trả kèm actual (nếu có) và tên hiển thị qua LEFT JOIN:
     * saleman_name, kpi_name, kpi_unit (alias của saleman.name, kpi.name, kpi.unit).
     */
    async read(domains, opts) {
        const records = await this.search(domains, Object.assign({}, opts, {
            includes: ['saleman', 'kpi'],
            fields: ['*', 'saleman.name', 'kpi.name', 'kpi.unit'],
        }));
        const Actual = this.db.getModel('kpi.actual');
        // Tên chủ hàng: owner nullable → load riêng (tránh phụ thuộc kiểu JOIN của includes,
        // INNER JOIN sẽ làm rớt dòng owner NULL = "Tất cả chủ hàng").
        const ownerIds = [...new Set(records.map((r) => r.owner).filter((v) => v != null))];
        const ownerMap = {};
        if (ownerIds.length) {
            const storers = await this.db.getModel('wh.storer').search([['id', 'IN', ownerIds]], { fields: ['id', 'name'] });
            for (const s of storers) {
                ownerMap[s.id] = s.name;
            }
        }
        for (const r of records) {
            r.owner_name = r.owner != null ? (ownerMap[r.owner] || null) : null;
            r.actual = (await Actual.first([['assignment', '=', r.id]])) || null;
        }
        return records;
    }
}

module.exports = KpiAssignment;
