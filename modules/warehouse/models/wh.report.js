const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const moment = require('moment');

class WhReport extends Model {
    constructor(db){
        super("wh_report", {}, db);
        this.name = 'wh.report';
    }
    async init(){}
    async sync(){}
    async write(args, options){}

    permissions(){
        return {
            xnt: auth.REPORT_XNT.id,
            stock_card: auth.REPORT_CARD.id,
            by_expires: auth.REPORT_CARD.id,
            combo_by_batch: auth.REPORT_CARD.id,
            combo: auth.REPORT_CARD.id,
            read: auth.REPORT_XNT.id,
            inv_check: auth.REPORT_XNT.id,
            instock_value: auth.REPORT_XNT.id,
            instock_dashboard: auth.REPORT_XNT.id,
            instock_analysis: auth.REPORT_XNT.id,
            // Load dùng chung — mọi user xem được report đều nạp được cấu hình cố định.
            dashboard_load_defaults: auth.REPORT_XNT.id,
            // Save chỉ dành cho user có quyền "Cấu hình báo cáo tồn kho".
            dashboard_save_defaults: auth.REPORT_CONFIG.id,
        }
    }

    /**
     * Cấu hình cố định cho dashboard tồn kho (Kho & Chủ hàng luôn áp mặc định).
     * Lưu trong res_setting id 'wh.instock_dashboard.defaults', value là JSON:
     *   {"warehouse":[{"id":1,"name":"..."}], "owner":[{"id":2,"name":"..."}]}
     * Dùng chung cho toàn hệ thống — user không có quyền wh_manage chỉ đọc được.
     */
    async dashboard_load_defaults(){
        const Setting = this.db.getModel('res.setting');
        const raw = await Setting.readStr('wh.instock_dashboard.defaults');
        if (!raw) return {warehouse: [], owner: [], category: [], category_exclude: false};
        try {
            const d = JSON.parse(raw);
            return {
                warehouse: Array.isArray(d.warehouse) ? d.warehouse : [],
                owner:     Array.isArray(d.owner) ? d.owner : [],
                category:  Array.isArray(d.category) ? d.category : [],
                category_exclude: !!d.category_exclude,
            };
        } catch(e){
            return {warehouse: [], owner: [], category: [], category_exclude: false};
        }
    }

    async dashboard_save_defaults(args){
        const Setting = this.db.getModel('res.setting');
        const clean = (arr) => (Array.isArray(arr) ? arr : [])
            .map(x => (x && typeof x === 'object') ? {id: x.id, name: x.name} : {id: x})
            .filter(x => x.id);
        const data = {
            warehouse: clean(args && args.warehouse),
            owner:     clean(args && args.owner),
            category:  clean(args && args.category),
            category_exclude: !!(args && args.category_exclude),
        };
        await Setting.write({
            id: 'wh.instock_dashboard.defaults',
            name: 'Dashboard tồn kho — cấu hình cố định',
            description: 'Kho & Chủ hàng & Ngành hàng luôn áp mặc định khi mở dashboard tồn kho',
            module: 'wh',
            category: 'wh.report',
            datatype: 'json',
            _value: JSON.stringify(data),
        });
        return data;
    }

    /**
     * Dashboard tồn kho — gộp KPI, phân bố theo tổng kho / chủ hàng / tuổi lô / HSD / cover.
     * Dùng chung nguồn với instock_value (per-lot), thêm warehouse + owner để pivot.
     * @param {*} args {warehouse, owner, category, product, price_type: 'po'|'list'}
     */
    async instock_dashboard(args, opts){
        //Chế độ demo — trả dữ liệu mẫu cứng để review UI mà không cần data thật/query DB.
        //Bật qua URL /admin/warehouse/report/instock-dashboard?demo=1
        if (args && args.demo === true){
            return this._demo_instock_dashboard();
        }
        const {warehouse, owner, category, product, price_type} = args || {};
        //Category từ cấu hình cố định: mảng ids + cờ exclude. Nếu user chọn 1 category cụ thể ở
        //header (args.category > 0) thì bỏ qua config, ưu tiên lựa chọn của user.
        const catIds = (args && Array.isArray(args.category_ids) && !(category > 0))
            ? args.category_ids.map(x => parseInt(x)).filter(Boolean)
            : [];
        const catExclude = !!(args && args.category_exclude) && catIds.length > 0;
        //--- 0. Ngày chốt tồn (mặc định hôm nay) ---
        let as_of = args && args.date ? moment(args.date) : moment();
        if (!as_of.isValid()) as_of = moment();
        as_of = as_of.startOf('day');
        const boundary = as_of.clone().add(1, 'day').toDate();
        const historical = as_of.isBefore(moment().startOf('day'));

        //--- 1. Tồn theo lô, gộp qua location, giữ warehouse+owner để pivot ---
        //$1 = status. $2 (mốc chặn) và $3 (ngày chốt) chỉ thêm khi historical vì Postgres
        //strict-check số param bind phải khớp số placeholder trong SQL.
        let params = historical ? [3, boundary, as_of.format('YYYY-MM-DD')] : [3];
        let _domains = [];
        if (Array.isArray(warehouse) && warehouse.length > 0){
            _domains.push(['w.warehouse', 'IN', warehouse.map(x => x.id || x)]);
        }else if (warehouse > 0){
            _domains.push(['w.warehouse', '=', warehouse]);
        }
        if (Array.isArray(owner) && owner.length > 0){
            _domains.push(['l.owner', 'IN', owner.map(x => x.id || x)]);
        }else if (owner > 0){
            _domains.push(['l.owner', '=', owner]);
        }
        if (Array.isArray(product) && product.length){
            _domains.push(['l.product', 'IN', product.map(x => x.id || x)]);
        }else if (product > 0){
            _domains.push(['l.product', '=', product]);
        }
        if (category > 0){
            _domains.push('|');
            _domains.push(['p.category_id', '=', category]);
            _domains.push(['c.ancestor_id', '=', category]);
        }
        let _where = this.db.utils.evalPrefix(_domains, params);
        //Clause bổ sung cho category_ids (từ cấu hình cố định) + exclude flag: match theo
        //p.category_id TRỰC TIẾP hoặc ancestor trong product_category_tree. Subquery IN để không
        //cần JOIN thêm bảng cây danh mục (đã có JOIN riêng phía dưới cho case single category).
        let catClause = '';
        if (catIds.length){
            params.push(catIds);
            const idx = params.length;
            catClause = ` AND ${catExclude ? 'NOT ' : ''}(
                p.category_id = ANY($${idx})
                OR p.category_id IN (SELECT category_id FROM product_category_tree WHERE ancestor_id = ANY($${idx}))
            )`;
        }

        let po_join = '';
        let price_expr;
        if (price_type == 'po'){
            po_join = 'LEFT JOIN pu_order_line po ON l.order_line_id = po.id';
            price_expr = 'COALESCE(po.price * po.quantity / NULLIF(po.qty_base, 0), l.price, 0)';
        }else{
            price_expr = 'COALESCE(p.list_price, 0)';
        }

        //Số lượng tồn tại ngày chốt: hiện tại lấy thẳng qty_instock, quá khứ dựng lại từ lịch sử xuất.
        //(cùng pattern instock_value/instock_to_date)
        let shipped_join = historical ? `
            LEFT JOIN LATERAL (
                SELECT SUM(o.quantity) as qty
                FROM wh_inventory_line_out o
                JOIN wh_inventory_line t1 ON t1.id = o.line
                WHERE o.line_source = l.id AND t1.ship_date < $2 AND t1.status <> 9
            ) sh ON TRUE` : '';
        let qty_expr = historical
            ? '(l.qty_base - COALESCE(sh.qty, 0))'
            : 'l.qty_instock';
        //Non-historical: giữ đúng WHERE gốc (chỉ qty_instock>0). Không thêm receive_date để
        //không loại bỏ dòng có receive_date NULL/tương lai (dữ liệu cũ có thể thiếu cột này).
        let stock_filter = historical
            ? 'l.receive_date < $2 AND l.last_instock_date >= $2'
            : 'l.qty_instock > 0';
        //HAVING chỉ cần cho nhánh historical (qty_base - đã xuất có thể = 0 → loại).
        let having_clause = historical ? `HAVING SUM(${qty_expr}) > 0` : '';
        //Tuổi tồn tính theo ngày chốt cho historical, còn hôm nay dùng now() để không lệ thuộc timezone của tham số.
        let age_expr = historical
            ? '($3::date - MIN(l.receive_date)::date)'
            : '(now()::date - MIN(l.receive_date)::date)';

        let sql = `
        WITH base AS (
            SELECT
                l.product, p.code, p.name, p.items_per_box, p.life_time AS shelf_life,
                l.owner, wh.id AS warehouse, wh.name AS warehouse_name,
                s.name AS owner_name,
                l.expired_date,
                l.batch_id,
                SUM(${qty_expr}) AS qty_instock,
                SUM((${qty_expr}) * (${price_expr})) AS value,
                MIN(l.receive_date) AS receive_date,
                ${age_expr} AS age
            FROM wh_inventory_line l
            JOIN wh_location w ON l.location = w.id
            JOIN wh_warehouse wh ON w.warehouse = wh.id
            JOIN product p ON l.product = p.id
            LEFT JOIN wh_storer s ON s.id = l.owner
            ${shipped_join}
            ${po_join}
            ${category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=${parseInt(category)}` : ''}
            WHERE l.status=$1 AND ${stock_filter} AND ${_where.text}${catClause}
            GROUP BY l.product, p.code, p.name, p.items_per_box, p.life_time, l.owner, wh.id, wh.name, s.name, l.expired_date, l.batch_id
            ${having_clause}
        )
        SELECT base.*, u.display_name AS unit_name
        FROM base
        LEFT JOIN LATERAL (
            SELECT ru.display_name
            FROM product_units pu
            JOIN res_unit ru ON pu.unit = ru.id AND ru.factor = 1
            WHERE pu.product = base.product
            LIMIT 1
        ) u ON true
        ORDER BY base.code, base.expired_date`;
        let rows = await this._query(sql, params);

        //--- 2. Số bán tháng liền trước NGÀY CHỐT theo product (cho cover) ---
        let sale_start = as_of.clone().subtract(1, 'month').startOf('month').toDate();
        let sale_end = as_of.clone().subtract(1, 'month').endOf('month').toDate();
        let sparams = [sale_start, sale_end];
        let s_domains = [];
        if (Array.isArray(warehouse) && warehouse.length > 0){
            s_domains.push(['sw.warehouse', 'IN', warehouse.map(x => x.id || x)]);
        }else if (warehouse > 0){
            s_domains.push(['sw.warehouse', '=', warehouse]);
        }
        if (Array.isArray(owner) && owner.length > 0){
            s_domains.push(['si.owner', 'IN', owner.map(x => x.id || x)]);
        }else if (owner > 0){
            s_domains.push(['si.owner', '=', owner]);
        }
        if (Array.isArray(product) && product.length){
            s_domains.push(['si.product', 'IN', product.map(x => x.id || x)]);
        }else if (product > 0){
            s_domains.push(['si.product', '=', product]);
        }
        let s_where = this.db.utils.evalPrefix(s_domains, sparams);
        let sale_sql = `
        SELECT si.product, sw.warehouse, si.owner, SUM(so.quantity) AS sold
        FROM wh_inventory_line si
        JOIN wh_inventory st ON si.inventory = st.id
        JOIN wh_location sw ON si.loc_from = sw.id
        JOIN wh_inventory_line_out so ON si.id = so.line
        WHERE st.type = 20 AND si.ship_date >= $1 AND si.ship_date <= $2 AND si.status IN (2, 3) AND ${s_where.text}
        GROUP BY si.product, sw.warehouse, si.owner`;
        let sale_rows = await this._query(sale_sql, sparams);
        let sold_key = (product, warehouse, owner) => `${product}|${warehouse}|${owner}`;
        let sold_map = {};
        let sold_by_product = {};
        for(let s of sale_rows){
            let q = parseFloat(s.sold) || 0;
            sold_map[sold_key(s.product, s.warehouse, s.owner)] = q;
            sold_by_product[s.product] = (sold_by_product[s.product] || 0) + q;
        }

        //--- 3. Aggregate cho các block --- (mốc time quy chiếu theo ngày chốt)
        let today = as_of.clone().startOf('day');
        let now = as_of.clone();

        //KPIs
        let total_value = 0, total_qty = 0;
        let sku_set = new Set();
        let expired_sku_set = new Set();
        //By warehouse: {warehouse_name -> {sku:Set, qty, value}}
        let by_wh = {};
        //By owner: {owner_name -> value}
        let by_owner = {};
        //Matrix: {warehouse_name -> {owner_name -> value}}
        let matrix = {};
        //Cover per (product, warehouse, owner)
        let cover_group = {};

        for(let r of rows){
            let qty = parseFloat(r.qty_instock) || 0;
            let val = parseFloat(r.value) || 0;
            r.qty_instock = qty;
            r.value = val;
            r.unit_price = qty > 0 ? val / qty : 0;
            r.qty_box = r.items_per_box > 0 ? qty / r.items_per_box : 0;
            r.months_to_expire = r.expired_date ? moment(r.expired_date).diff(now, 'months', true) : null;
            r.remaining_days = r.expired_date ? moment(r.expired_date).startOf('day').diff(today, 'days') : null;

            total_value += val;
            total_qty += qty;
            sku_set.add(r.product);
            //SKU đã hết hạn: đếm distinct product có ít nhất 1 lô remaining_days < 0.
            if (r.expired_date && r.remaining_days < 0) expired_sku_set.add(r.product);

            let whName = r.warehouse_name || '(N/A)';
            let whId = r.warehouse || 0;
            if (!by_wh[whName]) by_wh[whName] = {warehouse: whName, warehouse_id: whId, sku: new Set(), qty: 0, value: 0};
            by_wh[whName].sku.add(r.product);
            by_wh[whName].qty += qty;
            by_wh[whName].value += val;

            let owName = r.owner_name || '(N/A)';
            let owId = r.owner || 0;
            if (!by_owner[owName]) by_owner[owName] = {owner: owName, owner_id: owId, value: 0};
            by_owner[owName].value += val;

            if (!matrix[whName]) matrix[whName] = {warehouse_id: whId, owners: {}};
            if (!matrix[whName].owners[owName]) matrix[whName].owners[owName] = {owner_id: owId, value: 0};
            matrix[whName].owners[owName].value += val;

            let ck = sold_key(r.product, r.warehouse, r.owner);
            if (!cover_group[ck]){
                cover_group[ck] = {
                    product: r.product,
                    code: r.code,
                    name: r.name,
                    unit_name: r.unit_name,
                    warehouse: whName,
                    owner: owName,
                    qty: 0,
                    value: 0,
                    sold: sold_map[ck] || 0,
                };
            }
            cover_group[ck].qty += qty;
            cover_group[ck].value += val;
        }

        //Convert by_wh
        let by_warehouse = Object.values(by_wh).map(w => ({
            warehouse: w.warehouse,
            warehouse_id: w.warehouse_id,
            sku: w.sku.size,
            qty: w.qty,
            value: w.value,
        })).sort((a,b) => b.value - a.value);

        //By owner
        let by_owner_arr = Object.values(by_owner).sort((a,b) => b.value - a.value);

        //Matrix
        let owner_cols = by_owner_arr.map(o => ({name: o.owner, id: o.owner_id}));
        let matrix_rows = Object.entries(matrix).map(([wh, obj]) => {
            let row = {warehouse: wh, warehouse_id: obj.warehouse_id, total: 0, values: {}};
            for(let o of owner_cols){
                let v = (obj.owners[o.name] && obj.owners[o.name].value) || 0;
                row.values[o.name] = v;
                row.total += v;
            }
            return row;
        }).sort((a,b) => a.warehouse.localeCompare(b.warehouse, 'vi'));

        //Age details — theo SẢN PHẨM × TỔNG KHO (tree table).
        //Cha: (product, warehouse) — gộp qty, gom danh sách mã lô (batch_id),
        //      ngày nhập = MIN receive_date, tuổi = tuổi lô cũ nhất (worst-case).
        //Con: từng lô (row backend, mỗi row = 1 batch_id × HSD) với receive_date/expired_date/age/qty.
        let age_group = {}; //key = product|warehouse_id
        for(let r of rows){
            let key = `${r.product}|${r.warehouse || 0}`;
            let a = parseFloat(r.age) || 0;
            let qty = parseFloat(r.qty_instock) || 0;
            let val = parseFloat(r.value) || 0;
            if (!age_group[key]){
                age_group[key] = {
                    code: r.code, name: r.name,
                    unit_name: r.unit_name || '',
                    warehouse: r.warehouse_name,
                    warehouse_id: r.warehouse || 0,
                    batch_ids: [], qty: 0, value: 0,
                    receive_date: r.receive_date,
                    age: a,
                    lots: [],
                };
            }
            let g = age_group[key];
            if (r.batch_id && g.batch_ids.indexOf(r.batch_id) < 0) g.batch_ids.push(r.batch_id);
            g.qty += qty;
            g.value += val;
            //Ngày nhập của SP = ngày cũ nhất trong các lô → tuổi lấy theo lô cũ nhất.
            if (r.receive_date && (!g.receive_date || new Date(r.receive_date) < new Date(g.receive_date))){
                g.receive_date = r.receive_date;
                g.age = a;
            }
            g.lots.push({
                batch_id: r.batch_id,
                receive_date: r.receive_date,
                expired_date: r.expired_date,
                age: a,
                qty: qty,
                value: val,
            });
        }
        let age_details = Object.values(age_group).map(g => {
            g.lots.sort((a, b) => (b.age || 0) - (a.age || 0));
            //Cột "Số lô" hiển thị mã lô: join list các batch_id (VD "1023, 1041"). Số lượng lô còn giữ ở lots[].length.
            g.batch_ids_text = g.batch_ids.length ? g.batch_ids.join(', ') : '';
            g.lot_count = g.lots.length;
            return g;
        }).sort((a,b) => {
            let c = (a.code || '').localeCompare(b.code || '');
            if (c !== 0) return c;
            return (a.warehouse || '').localeCompare(b.warehouse || '', 'vi');
        });

        //Age buckets — theo SẢN PHẨM (mỗi SP xếp vào bucket dựa trên tuổi của lô cũ nhất).
        let age_buckets = [
            {label: '0-30 ngày', count: 0},
            {label: '31-60 ngày', count: 0},
            {label: '61-90 ngày', count: 0},
            {label: '>90 ngày', count: 0},
        ];
        //Đếm distinct product (không đếm trùng khi 1 SP có ở nhiều kho).
        let product_oldest_age = {};
        for(let g of age_details){
            let prev = product_oldest_age[g.code];
            if (prev == null || g.age > prev) product_oldest_age[g.code] = g.age;
        }
        for(let code in product_oldest_age){
            let a = product_oldest_age[code];
            if (a <= 30) age_buckets[0].count++;
            else if (a <= 60) age_buckets[1].count++;
            else if (a <= 90) age_buckets[2].count++;
            else age_buckets[3].count++;
        }

        //Expiry details — tree table (product × owner × warehouse).
        //Cha: gom qty, lấy HSD sớm nhất + remaining_days min (worst-case), tỷ lệ tiêu hao dựa
        //     trên lô sớm nhất. Số lô = distinct batch_id.
        //Con: từng lô có expired_date, kèm remaining_days và tỷ lệ riêng của lô.
        //Tỷ lệ ĐÃ TIÊU HAO = 1 − remaining_days / (shelf_life × 30). Clamp [0..1], null nếu chưa khai THSD.
        function _calc_ratio(remaining, sl_months){
            if (!sl_months || sl_months <= 0) return null;
            let r = 1 - (remaining / (sl_months * 30));
            if (r < 0) r = 0; if (r > 1) r = 1;
            return r;
        }
        let expiry_group = {};
        for(let r of rows){
            if (r.remaining_days == null) continue;
            let key = `${r.product}|${r.owner || 0}|${r.warehouse || 0}`;
            let d = parseInt(r.remaining_days);
            let sl = r.shelf_life > 0 ? parseInt(r.shelf_life) : null;
            let q = parseFloat(r.qty_instock) || 0;
            if (!expiry_group[key]){
                expiry_group[key] = {
                    code: r.code, name: r.name,
                    unit_name: r.unit_name || '',
                    owner: r.owner_name, warehouse: r.warehouse_name,
                    expired_date: r.expired_date,
                    remaining_days: d,
                    qty: 0,
                    shelf_life_months: sl,
                    batch_ids: [],
                    lots: [],
                };
            }
            let g = expiry_group[key];
            g.qty += q;
            if (r.batch_id && g.batch_ids.indexOf(r.batch_id) < 0) g.batch_ids.push(r.batch_id);
            //Cha giữ HSD sớm nhất → phản ánh mức độ bức bách của SKU.
            if (d < g.remaining_days){
                g.remaining_days = d;
                g.expired_date = r.expired_date;
            }
            g.lots.push({
                batch_id: r.batch_id,
                expired_date: r.expired_date,
                remaining_days: d,
                qty: q,
                ratio: _calc_ratio(d, sl),
            });
        }
        let expiry_details = Object.values(expiry_group).map(g => {
            g.ratio = _calc_ratio(g.remaining_days, g.shelf_life_months);
            g.batch_ids_text = g.batch_ids.length ? g.batch_ids.join(', ') : '';
            g.lot_count = g.lots.length;
            //Lô có HSD sớm nhất lên đầu — khớp mức độ ưu tiên xử lý.
            g.lots.sort((a, b) => (a.remaining_days || 0) - (b.remaining_days || 0));
            return g;
        }).sort((a,b) => a.remaining_days - b.remaining_days);

        //Expiry buckets — đếm theo SKU (distinct product-warehouse-owner) trong từng nhóm HSD.
        let expiry_buckets = [
            {label: 'Đã hết hạn', count: 0},
            {label: '≤30 ngày', count: 0},
            {label: '>30-60 ngày', count: 0},
            {label: '>60-90 ngày', count: 0},
            {label: '>3-6 tháng', count: 0},
            {label: '>6 tháng', count: 0},
        ];
        for(let g of expiry_details){
            let d = g.remaining_days;
            if (d < 0) expiry_buckets[0].count++;
            else if (d <= 30) expiry_buckets[1].count++;
            else if (d <= 60) expiry_buckets[2].count++;
            else if (d <= 90) expiry_buckets[3].count++;
            else if (d <= 180) expiry_buckets[4].count++;
            else expiry_buckets[5].count++;
        }

        //Cover details + buckets
        let cover_arr = Object.values(cover_group).map(g => {
            let months = g.sold > 0 ? (g.qty / g.sold) : null;
            return {
                code: g.code, name: g.name,
                unit_name: g.unit_name,
                owner: g.owner, warehouse: g.warehouse,
                sold: g.sold,
                months_of_stock: months,
                value: g.value,
                qty: g.qty,
            };
        });
        //Bucket cuối "Không bán" gom các SKU có sold = 0 (months_of_stock = null) — trước đây bị bỏ qua.
        let cover_buckets = [
            {label: '≤0.3 tháng', sku: 0, value: 0},
            {label: '0.3-0.5 tháng', sku: 0, value: 0},
            {label: '0.5-1 tháng', sku: 0, value: 0},
            {label: '1-3 tháng', sku: 0, value: 0},
            {label: '>3 tháng', sku: 0, value: 0},
            {label: '∞ (Không bán)', sku: 0, value: 0},
        ];
        for(let c of cover_arr){
            let m = c.months_of_stock;
            if (m == null) { cover_buckets[5].sku++; cover_buckets[5].value += c.value; continue; }
            if (m <= 0.3) { cover_buckets[0].sku++; cover_buckets[0].value += c.value; }
            else if (m <= 0.5) { cover_buckets[1].sku++; cover_buckets[1].value += c.value; }
            else if (m <= 1) { cover_buckets[2].sku++; cover_buckets[2].value += c.value; }
            else if (m <= 3) { cover_buckets[3].sku++; cover_buckets[3].value += c.value; }
            else { cover_buckets[4].sku++; cover_buckets[4].value += c.value; }
        }
        cover_arr.sort((a,b) => (a.code || '').localeCompare(b.code || ''));

        //--- 4. Trend giá trị tồn 6 tháng gần nhất (theo Tổng kho) ---
        //Chạy 6 SQL slim song song, mỗi query = tổng value theo warehouse tại cuối mỗi tháng.
        const trend = await this._trend_value_by_warehouse(as_of, {
            warehouse, owner, category, product, price_type,
            category_ids: catIds, category_exclude: catExclude,
        }, 6);

        return {
            kpis: {
                total_value,
                total_qty,
                sku_active: sku_set.size,
                expired_sku: expired_sku_set.size,
            },
            by_warehouse,
            by_owner: by_owner_arr,
            matrix: {
                owners: owner_cols,
                rows: matrix_rows,
                total: total_value,
            },
            age_buckets,
            age_details,
            expiry_buckets,
            expiry_details,
            cover_buckets,
            cover_details: cover_arr,
            trend,
        };
    }

    /**
     * Báo cáo phân tích tồn kho theo giá trị — dashboard nâng cao.
     * Cùng nguồn dữ liệu với instock_dashboard (per-lot inventory + sales month T-1),
     * nhưng roll-up sâu hơn để phục vụ 6 mục: overview, top vấn đề A-E, HSD, TTK,
     * tuổi tồn, kho, chủ hàng.
     * Rủi ro A/B/C/D:
     *  A = Hàng chết: SKU × kho không có SL bán kỳ trước
     *  B = Đã hết hạn: lô có remaining_days < 0
     *  C = Cận hạn: 0 <= pctremain < 70% (còn <70% thời hạn sử dụng)
     *  D = Tồn lâu: age > 365 ngày
     */
    async instock_analysis(args, opts){
        const {warehouse, owner, category, product, price_type} = args || {};
        const catIds = (args && Array.isArray(args.category_ids) && !(category > 0))
            ? args.category_ids.map(x => parseInt(x)).filter(Boolean) : [];
        const catExclude = !!(args && args.category_exclude) && catIds.length > 0;
        let as_of = args && args.date ? moment(args.date) : moment();
        if (!as_of.isValid()) as_of = moment();
        as_of = as_of.startOf('day');
        const boundary = as_of.clone().add(1, 'day').toDate();
        const historical = as_of.isBefore(moment().startOf('day'));

        let params = historical ? [3, boundary, as_of.format('YYYY-MM-DD')] : [3];
        let _domains = [];
        if (Array.isArray(warehouse) && warehouse.length > 0){
            _domains.push(['w.warehouse', 'IN', warehouse.map(x => x.id || x)]);
        }else if (warehouse > 0){ _domains.push(['w.warehouse', '=', warehouse]); }
        if (Array.isArray(owner) && owner.length > 0){
            _domains.push(['l.owner', 'IN', owner.map(x => x.id || x)]);
        }else if (owner > 0){ _domains.push(['l.owner', '=', owner]); }
        if (product > 0){ _domains.push(['l.product', '=', product]); }
        if (category > 0){
            _domains.push('|');
            _domains.push(['p.category_id', '=', category]);
            _domains.push(['c.ancestor_id', '=', category]);
        }
        let _where = this.db.utils.evalPrefix(_domains, params);
        let catClause = '';
        if (catIds.length){
            params.push(catIds);
            const idx = params.length;
            catClause = ` AND ${catExclude ? 'NOT ' : ''}(
                p.category_id = ANY($${idx})
                OR p.category_id IN (SELECT category_id FROM product_category_tree WHERE ancestor_id = ANY($${idx}))
            )`;
        }

        let po_join = '';
        let price_expr;
        if (price_type == 'po'){
            po_join = 'LEFT JOIN pu_order_line po ON l.order_line_id = po.id';
            price_expr = 'COALESCE(po.price * po.quantity / NULLIF(po.qty_base, 0), l.price, 0)';
        }else{
            price_expr = 'COALESCE(p.list_price, 0)';
        }
        let shipped_join = historical ? `
            LEFT JOIN LATERAL (
                SELECT SUM(o.quantity) as qty
                FROM wh_inventory_line_out o
                JOIN wh_inventory_line t1 ON t1.id = o.line
                WHERE o.line_source = l.id AND t1.ship_date < $2 AND t1.status <> 9
            ) sh ON TRUE` : '';
        let qty_expr = historical ? '(l.qty_base - COALESCE(sh.qty, 0))' : 'l.qty_instock';
        let stock_filter = historical
            ? 'l.receive_date < $2 AND l.last_instock_date >= $2'
            : 'l.qty_instock > 0';
        let having_clause = historical ? `HAVING SUM(${qty_expr}) > 0` : '';
        let age_expr = historical
            ? '($3::date - MIN(l.receive_date)::date)'
            : '(now()::date - MIN(l.receive_date)::date)';

        let sql = `
        SELECT
            l.product, p.code, p.name, p.items_per_box, p.life_time AS shelf_life,
            l.owner, wh.id AS warehouse_id, wh.name AS warehouse_name,
            s.name AS owner_name,
            l.expired_date,
            l.batch_id,
            SUM(${qty_expr}) AS qty_instock,
            SUM((${qty_expr}) * (${price_expr})) AS value,
            MIN(l.receive_date) AS receive_date,
            ${age_expr} AS age
        FROM wh_inventory_line l
        JOIN wh_location w ON l.location = w.id
        JOIN wh_warehouse wh ON w.warehouse = wh.id
        JOIN product p ON l.product = p.id
        LEFT JOIN wh_storer s ON s.id = l.owner
        ${shipped_join}
        ${po_join}
        ${category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=${parseInt(category)}` : ''}
        WHERE l.status=$1 AND ${stock_filter} AND ${_where.text}${catClause}
        GROUP BY l.product, p.code, p.name, p.items_per_box, p.life_time, l.owner, wh.id, wh.name, s.name, l.expired_date, l.batch_id
        ${having_clause}
        ORDER BY p.code`;
        let rows = await this._query(sql, params);

        //--- Sales luỹ kế 6 tháng gần nhất (từ đầu tháng T-5 đến as_of) ---
        //Dùng cho số tháng bán hàng bình quân: sothang_banhang = tồn / (sales_6t / 6).
        const SALE_MONTHS = 6;
        let sale_start = as_of.clone().subtract(SALE_MONTHS - 1, 'months').startOf('month').toDate();
        let sale_end = as_of.clone().endOf('day').toDate();
        let sparams = [sale_start, sale_end];
        let s_domains = [];
        if (Array.isArray(warehouse) && warehouse.length > 0){
            s_domains.push(['sw.warehouse', 'IN', warehouse.map(x => x.id || x)]);
        }else if (warehouse > 0){ s_domains.push(['sw.warehouse', '=', warehouse]); }
        if (Array.isArray(owner) && owner.length > 0){
            s_domains.push(['si.owner', 'IN', owner.map(x => x.id || x)]);
        }else if (owner > 0){ s_domains.push(['si.owner', '=', owner]); }
        if (product > 0){ s_domains.push(['si.product', '=', product]); }
        let s_where = this.db.utils.evalPrefix(s_domains, sparams);
        let sale_sql = `
        SELECT si.product, sw.warehouse, si.owner, SUM(so.quantity) AS sold
        FROM wh_inventory_line si
        JOIN wh_inventory st ON si.inventory = st.id
        JOIN wh_location sw ON si.loc_from = sw.id
        JOIN wh_inventory_line_out so ON si.id = so.line
        WHERE st.type = 20 AND si.ship_date >= $1 AND si.ship_date <= $2 AND si.status IN (2, 3) AND ${s_where.text}
        GROUP BY si.product, sw.warehouse, si.owner`;
        let sale_rows = await this._query(sale_sql, sparams);
        const sold_key = (p, w, o) => `${p}|${w}|${o}`;
        const sold_map = {};
        for(const s of sale_rows){
            sold_map[sold_key(s.product, s.warehouse, s.owner)] = parseFloat(s.sold) || 0;
        }

        //--- Chuẩn hoá rows + tính remaining/ratio/pctremain ---
        const today = as_of.clone().startOf('day');
        for (const r of rows){
            r.qty_instock = parseFloat(r.qty_instock) || 0;
            r.value = parseFloat(r.value) || 0;
            r.age = parseFloat(r.age) || 0;
            r.remaining_days = r.expired_date ? moment(r.expired_date).startOf('day').diff(today, 'days') : null;
            const sl = r.shelf_life > 0 ? parseInt(r.shelf_life) : null;
            r.shelf_life_months = sl;
            //pctremain: HTML định nghĩa = remaining_days / (shelf_life_months * 30) * 100. Nếu < 0 = đã hết hạn.
            if (r.remaining_days != null && sl){
                r.pctremain = r.remaining_days / (sl * 30) * 100;
            }else{
                r.pctremain = null;
            }
        }

        //--- Overview counts ---
        let total_value = 0, total_qty = 0;
        const sku_set = new Set();
        const lot_keys = new Set();
        const kho_set = new Set();
        const chu_set = new Set();
        let expired_val = 0, expired_n = 0;
        let no_date_val = 0, no_date_n = 0;
        let old_val = 0, old_n = 0;
        for (const r of rows){
            total_value += r.value;
            total_qty += r.qty_instock;
            sku_set.add(r.product);
            lot_keys.add(`${r.batch_id}|${r.expired_date}`);
            if (r.warehouse_name) kho_set.add(r.warehouse_name);
            if (r.owner_name) chu_set.add(r.owner_name);
            if (r.remaining_days != null && r.remaining_days < 0){ expired_val += r.value; expired_n++; }
            if (r.remaining_days == null){ no_date_val += r.value; no_date_n++; }
            if (r.age > 365){ old_val += r.value; old_n++; }
        }

        //--- By kho ---
        const kho_agg = {};
        for (const r of rows){
            const k = r.warehouse_name || '(N/A)';
            if (!kho_agg[k]){
                kho_agg[k] = {Kho: k, warehouse_id: r.warehouse_id, GiaTri: 0, SL: 0, sku: new Set(), lots: new Set()};
            }
            kho_agg[k].GiaTri += r.value;
            kho_agg[k].SL += r.qty_instock;
            kho_agg[k].sku.add(r.product);
            kho_agg[k].lots.add(`${r.batch_id}|${r.expired_date}`);
        }
        const by_kho = Object.values(kho_agg).map(k => ({
            Kho: k.Kho, warehouse_id: k.warehouse_id,
            GiaTri_ty: +(k.GiaTri / 1e9).toFixed(3),
            SL: Math.round(k.SL),
            SKU: k.sku.size, Lo: k.lots.size,
            Pct: total_value ? +((k.GiaTri / total_value) * 100).toFixed(1) : 0,
            _val: k.GiaTri,
        })).sort((a,b) => b._val - a._val);

        //--- By chủ hàng ---
        const chu_agg = {};
        for (const r of rows){
            const c = r.owner_name || '(N/A)';
            if (!chu_agg[c]){
                chu_agg[c] = {ChuHang: c, owner_id: r.owner, GiaTri: 0, sku: new Set(), lots: new Set()};
            }
            chu_agg[c].GiaTri += r.value;
            chu_agg[c].sku.add(r.product);
            chu_agg[c].lots.add(`${r.batch_id}|${r.expired_date}`);
        }
        const by_chuhang = Object.values(chu_agg).map(c => ({
            ChuHang: c.ChuHang, owner_id: c.owner_id,
            GiaTri_ty: +(c.GiaTri / 1e9).toFixed(3),
            SKU: c.sku.size, Lo: c.lots.size,
            Pct: total_value ? +((c.GiaTri / total_value) * 100).toFixed(1) : 0,
        })).sort((a,b) => b.GiaTri_ty - a.GiaTri_ty);

        //--- Kho × Chủ hàng matrix (chỉ giá trị) ---
        const kho_list = by_kho.map(k => k.Kho).sort();
        const chu_list = by_chuhang.map(c => c.ChuHang).sort();
        const matrix_data = kho_list.map(k => chu_list.map(c => 0));
        for (const r of rows){
            const ki = kho_list.indexOf(r.warehouse_name || '(N/A)');
            const ci = chu_list.indexOf(r.owner_name || '(N/A)');
            if (ki >= 0 && ci >= 0) matrix_data[ki][ci] += r.value;
        }
        const kho_chuhang_matrix = {
            kho: kho_list, chuhang: chu_list,
            data: matrix_data.map(row => row.map(v => +(v / 1e9).toFixed(3))),
        };

        //--- A. Hàng chết (no sale) — theo tổ hợp SKU × Kho (không có bán kỳ trước) ---
        //Gom rows theo (product, warehouse) rồi check sold_map trên bất kỳ owner nào.
        const sku_wh_agg = {};
        for (const r of rows){
            const key = `${r.product}|${r.warehouse_id}`;
            if (!sku_wh_agg[key]){
                sku_wh_agg[key] = {
                    sku: r.code, ten: r.name, product: r.product,
                    warehouse: r.warehouse_name, warehouse_id: r.warehouse_id,
                    owners: new Set(), value: 0, qty: 0,
                };
            }
            sku_wh_agg[key].owners.add(r.owner);
            sku_wh_agg[key].value += r.value;
            sku_wh_agg[key].qty += r.qty_instock;
        }
        //Sold theo (product, warehouse) — cộng qua các owner
        const sold_by_pw = {};
        for (const s of sale_rows){
            const k = `${s.product}|${s.warehouse}`;
            sold_by_pw[k] = (sold_by_pw[k] || 0) + (parseFloat(s.sold) || 0);
        }
        const dead_groups = []; // hàng chết
        for (const key of Object.keys(sku_wh_agg)){
            const g = sku_wh_agg[key];
            const sold = sold_by_pw[key] || 0;
            g.sold = sold;
            if (sold <= 0) dead_groups.push(g);
        }
        const no_sale_val = dead_groups.reduce((s, g) => s + g.value, 0);
        const no_sale_n = dead_groups.length;
        const no_sale_n_groups_total = Object.keys(sku_wh_agg).length;
        //Số lô hàng chết
        const dead_lot_keys = new Set();
        for (const r of rows){
            const k = `${r.product}|${r.warehouse_id}`;
            if (sold_by_pw[k] > 0) continue;
            dead_lot_keys.add(`${r.batch_id}|${r.expired_date}`);
        }

        //Kho dead ranking
        const kho_dead_agg = {};
        for (const g of dead_groups){
            const k = g.warehouse || '(N/A)';
            if (!kho_dead_agg[k]) kho_dead_agg[k] = 0;
            kho_dead_agg[k] += g.value;
        }
        const kho_dead_ranking = by_kho.map(k => {
            const dead = kho_dead_agg[k.Kho] || 0;
            return {
                Kho: k.Kho, GiaTri_ty: k.GiaTri_ty,
                Dead_ty: +(dead / 1e9).toFixed(3),
                DeadPct: k._val ? +((dead / k._val) * 100).toFixed(2) : 0,
            };
        }).sort((a,b) => b.Dead_ty - a.Dead_ty);

        //Top 10 SKU dead — gom SKU across warehouses
        const sku_dead_agg = {};
        for (const g of dead_groups){
            if (!sku_dead_agg[g.sku]){
                sku_dead_agg[g.sku] = {sku: g.sku, ten: g.ten, no_sale: 0, kho: new Set()};
            }
            sku_dead_agg[g.sku].no_sale += g.value;
            sku_dead_agg[g.sku].kho.add(g.warehouse);
        }
        const top10_dead_sku = Object.values(sku_dead_agg)
            .sort((a,b) => b.no_sale - a.no_sale).slice(0, 10)
            .map(x => ({sku: x.sku, ten: x.ten, kho: Array.from(x.kho).sort(),
                no_sale_ty: +(x.no_sale / 1e9).toFixed(3)}));
        const dead_sku_by_kho = dead_groups.slice().sort((a,b) => b.value - a.value)
            .map(g => ({sku: g.sku, ten: g.ten, kho: [g.warehouse], no_sale_ty: +(g.value / 1e9).toFixed(3)}));

        //--- B. Đã hết hạn — lô có remaining < 0 ---
        const kho_exp_agg = {};
        const expired_lots = [];
        for (const r of rows){
            if (r.remaining_days == null || r.remaining_days >= 0) continue;
            const k = r.warehouse_name || '(N/A)';
            if (!kho_exp_agg[k]) kho_exp_agg[k] = {exp: 0, count: 0};
            kho_exp_agg[k].exp += r.value;
            kho_exp_agg[k].count++;
            expired_lots.push({
                sku: r.code, ten: r.name, kho: r.warehouse_name,
                hsd: r.expired_date ? moment(r.expired_date).format('DD/MM/YYYY') : null,
                conthang: r.expired_date ? +moment(r.expired_date).diff(today, 'months', true).toFixed(2) : null,
                giatri: Math.round(r.value),
            });
        }
        const expired_kho_ranking = by_kho.map(k => {
            const ex = kho_exp_agg[k.Kho] || {exp: 0, count: 0};
            return {
                Kho: k.Kho, Tot_ty: k.GiaTri_ty,
                Exp_ty: +(ex.exp / 1e9).toFixed(3),
                Pct: k._val ? +((ex.exp / k._val) * 100).toFixed(2) : 0,
                ExpN: ex.count,
            };
        }).sort((a,b) => b.Exp_ty - a.Exp_ty);
        const top10_expired_lot = expired_lots.slice()
            .sort((a,b) => b.giatri - a.giatri).slice(0, 10);

        //--- C. Cận hạn — 0 <= remaining và pctremain < 70% ---
        const kho_ne_agg = {};
        const near_lots = [];
        for (const r of rows){
            if (r.remaining_days == null || r.remaining_days < 0) continue;
            if (r.pctremain == null || r.pctremain >= 70) continue;
            const k = r.warehouse_name || '(N/A)';
            if (!kho_ne_agg[k]) kho_ne_agg[k] = {v: 0, count: 0};
            kho_ne_agg[k].v += r.value;
            kho_ne_agg[k].count++;
            near_lots.push({
                sku: r.code, ten: r.name, kho: r.warehouse_name,
                chu: r.owner_name,
                hsd: r.expired_date ? moment(r.expired_date).format('DD/MM/YYYY') : null,
                conthang: r.expired_date ? +moment(r.expired_date).diff(today, 'months', true).toFixed(2) : null,
                pctremain: +r.pctremain.toFixed(2),
                giatri: Math.round(r.value),
                sl: Math.round(r.qty_instock),
                hethan: false,
            });
        }
        const nearexp_kho_ranking = by_kho.map(k => {
            const ne = kho_ne_agg[k.Kho] || {v: 0, count: 0};
            return {
                Kho: k.Kho, Tot_ty: k.GiaTri_ty,
                Watch_ty: +(ne.v / 1e9).toFixed(3),
                Pct: k._val ? +((ne.v / k._val) * 100).toFixed(2) : 0,
                WatchN: ne.count,
            };
        }).sort((a,b) => b.Watch_ty - a.Watch_ty);
        const top10_nearexp_lot = near_lots.slice()
            .sort((a,b) => a.pctremain - b.pctremain).slice(0, 10);
        //near_expiry_table = expired + near, sort theo pctremain (âm nghĩa là đã hết hạn)
        const near_expiry_all = [];
        for (const r of rows){
            if (r.remaining_days == null) continue;
            if (r.remaining_days >= 0 && (r.pctremain == null || r.pctremain >= 70)) continue;
            near_expiry_all.push({
                sku: r.code, ten: r.name, kho: r.warehouse_name, chu: r.owner_name,
                hsd: r.expired_date ? moment(r.expired_date).format('DD/MM/YYYY') : null,
                conthang: r.expired_date ? +moment(r.expired_date).diff(today, 'months', true).toFixed(2) : null,
                pctremain: r.pctremain != null ? +r.pctremain.toFixed(2) : null,
                giatri: Math.round(r.value),
                sl: Math.round(r.qty_instock),
                hethan: r.remaining_days < 0,
            });
        }
        near_expiry_all.sort((a,b) => {
            const pa = a.pctremain == null ? Infinity : a.pctremain;
            const pb = b.pctremain == null ? Infinity : b.pctremain;
            return pa - pb;
        });
        const near_expiry_summary = {n: near_expiry_all.length,
            val_ty: +(near_expiry_all.reduce((s,x) => s+x.giatri, 0) / 1e9).toFixed(3)};

        //--- D. Tồn lâu (>365 ngày), gom theo product ---
        const kho_old_agg = {};
        const sku_old_agg = {};
        for (const r of rows){
            if (r.age <= 365) continue;
            const k = r.warehouse_name || '(N/A)';
            if (!kho_old_agg[k]) kho_old_agg[k] = {v: 0, count: 0};
            kho_old_agg[k].v += r.value;
            kho_old_agg[k].count++;
            if (!sku_old_agg[r.code]){
                sku_old_agg[r.code] = {sku: r.code, ten: r.name, val: 0, maxage: 0, kho: new Set()};
            }
            sku_old_agg[r.code].val += r.value;
            sku_old_agg[r.code].kho.add(r.warehouse_name);
            if (r.age > sku_old_agg[r.code].maxage) sku_old_agg[r.code].maxage = r.age;
        }
        const old_kho_ranking = by_kho.map(k => {
            const o = kho_old_agg[k.Kho] || {v: 0, count: 0};
            return {
                Kho: k.Kho, Tot_ty: k.GiaTri_ty,
                Old_ty: +(o.v / 1e9).toFixed(3),
                Pct: k._val ? +((o.v / k._val) * 100).toFixed(2) : 0,
                OldN: o.count,
            };
        }).sort((a,b) => b.Old_ty - a.Old_ty);
        const top10_old_sku = Object.values(sku_old_agg)
            .sort((a,b) => b.val - a.val).slice(0, 10)
            .map(x => ({sku: x.sku, ten: x.ten, kho: Array.from(x.kho).sort(),
                val_ty: +(x.val / 1e9).toFixed(3), maxage: Math.round(x.maxage)}));

        //--- Age buckets (6-bucket) ---
        const age_bounds = [
            {label: '0-30 ngày', min: 0, max: 30},
            {label: '31-60 ngày', min: 31, max: 60},
            {label: '61-90 ngày', min: 61, max: 90},
            {label: '91-180 ngày', min: 91, max: 180},
            {label: '181-365 ngày', min: 181, max: 365},
            {label: '>365 ngày', min: 366, max: Infinity},
        ];
        const age_buckets = age_bounds.map(b => ({AgeBucket: b.label, GiaTri_ty: 0, Lo: 0, SKU: 0, _sku: new Set()}));
        for (const r of rows){
            const bi = age_bounds.findIndex(b => r.age >= b.min && r.age <= b.max);
            if (bi < 0) continue;
            age_buckets[bi].GiaTri_ty += r.value;
            age_buckets[bi].Lo++;
            age_buckets[bi]._sku.add(r.product);
        }
        for (const b of age_buckets){
            b.GiaTri_ty = +(b.GiaTri_ty / 1e9).toFixed(3);
            b.SKU = b._sku.size;
            delete b._sku;
        }

        //--- HSD buckets ---
        const hsd_buckets = [
            {HSDBucket: 'Đã hết hạn', GiaTri_ty: 0, Lo: 0},
            {HSDBucket: '<1 tháng', GiaTri_ty: 0, Lo: 0},
            {HSDBucket: '1-3 tháng', GiaTri_ty: 0, Lo: 0},
            {HSDBucket: '3-6 tháng', GiaTri_ty: 0, Lo: 0},
            {HSDBucket: '>6 tháng', GiaTri_ty: 0, Lo: 0},
        ];
        //placeholder: HSD > 2050 → coi là mã giữ chỗ, tách riêng
        let placeholder_val = 0, placeholder_n = 0;
        for (const r of rows){
            if (r.remaining_days == null) continue;
            const y = moment(r.expired_date).year();
            if (y >= 2050){ placeholder_val += r.value; placeholder_n++; continue; }
            const months = moment(r.expired_date).diff(today, 'months', true);
            let bi;
            if (r.remaining_days < 0) bi = 0;
            else if (months < 1) bi = 1;
            else if (months < 3) bi = 2;
            else if (months < 6) bi = 3;
            else bi = 4;
            hsd_buckets[bi].GiaTri_ty += r.value;
            hsd_buckets[bi].Lo++;
        }
        for (const b of hsd_buckets){ b.GiaTri_ty = +(b.GiaTri_ty / 1e9).toFixed(3); }

        //--- TTK buckets — Số tháng tồn kho = tồn / bán kỳ trước ---
        const ttk_bounds = [
            {label: 'Vô cực (không bán)', test: (m) => m == null},
            {label: '<1 tháng', test: (m) => m != null && m < 1},
            {label: '1-3 tháng', test: (m) => m != null && m >= 1 && m < 3},
            {label: '3-6 tháng', test: (m) => m != null && m >= 3 && m < 6},
            {label: '6-12 tháng', test: (m) => m != null && m >= 6 && m < 12},
            {label: '>12 tháng', test: (m) => m != null && m >= 12},
        ];
        const ttk_buckets = ttk_bounds.map(b => ({TTKBucket: b.label, GiaTri_ty: 0, Nhom: 0, Lo: 0}));
        const ttk_lot_rows = []; //all lots with TTK info
        const high_ttk_map = {}; //cover cho SKU-Kho có TTK >= 12
        //TTK theo (product, warehouse) — cover value = giá trị tồn / (sold qty / 1 tháng)?
        //HTML dùng: TTK = tồn hiện tại / SL bán kỳ trước (theo SL). Ở đây ta có sold qty.
        for (const key of Object.keys(sku_wh_agg)){
            const g = sku_wh_agg[key];
            const sold = sold_by_pw[key] || 0;
            //TTK = qty tồn / (sold qty / 1) → tháng (giả định sold là 1 tháng gần nhất).
            const ttk = sold > 0 ? (g.qty / sold) : null;
            const bi = ttk_bounds.findIndex(b => b.test(ttk));
            if (bi >= 0){
                ttk_buckets[bi].GiaTri_ty += g.value;
                ttk_buckets[bi].Nhom++;
            }
            //Đếm số lô của tổ hợp SKU-Kho
            //(dùng rows đã group để đếm distinct batch trong (product, warehouse))
            const bucket_label = bi >= 0 ? ttk_bounds[bi].label : null;
            const rec = {
                sku: g.sku, ten: g.ten, kho: g.warehouse,
                giatri: Math.round(g.value),
                ttk: ttk == null ? null : +ttk.toFixed(2),
                banky: Math.round(sold),
                bucket: bucket_label,
            };
            ttk_lot_rows.push(rec);
            if (ttk != null && ttk >= 12){
                high_ttk_map[key] = rec;
            }
        }
        //Đếm số lô theo bucket từ rows raw
        for (const r of rows){
            const key = `${r.product}|${r.warehouse_id}`;
            const sold = sold_by_pw[key] || 0;
            const ttk = sold > 0 ? (r.qty_instock / sold) : null; //ước lượng theo tổng SKU-Kho
            //Đơn giản: gán theo bucket của SKU-Kho
            const g_sold = sold_by_pw[key] || 0;
            const sku_qty = sku_wh_agg[key].qty;
            const sku_ttk = g_sold > 0 ? (sku_qty / g_sold) : null;
            const bi = ttk_bounds.findIndex(b => b.test(sku_ttk));
            if (bi >= 0) ttk_buckets[bi].Lo++;
        }
        for (const b of ttk_buckets){ b.GiaTri_ty = +(b.GiaTri_ty / 1e9).toFixed(3); }
        const high_ttk_table = Object.values(high_ttk_map)
            .sort((a,b) => b.giatri - a.giatri).slice(0, 30)
            .map(x => ({sku: x.sku, ten: x.ten, kho: x.kho,
                ttk: x.ttk, giatri: x.giatri, banky: x.banky}));

        //--- SKU table (gom theo product) ---
        const sku_agg = {};
        for (const r of rows){
            if (!sku_agg[r.product]){
                sku_agg[r.product] = {
                    sku: r.code, ten: r.name, product: r.product,
                    dvt: '',
                    giatri: 0, sl: 0, lots: new Set(),
                    kho: new Set(), chu: new Set(),
                    tuoi_min: Infinity, tuoi_max: 0, tuoi_wsum: 0, tuoi_wden: 0,
                    hsd_gan_nhat: null,
                    no_sale_val: 0,
                };
            }
            const g = sku_agg[r.product];
            g.giatri += r.value;
            g.sl += r.qty_instock;
            g.lots.add(`${r.batch_id}|${r.expired_date}`);
            if (r.warehouse_name) g.kho.add(r.warehouse_name);
            if (r.owner_name) g.chu.add(r.owner_name);
            if (r.age < g.tuoi_min) g.tuoi_min = r.age;
            if (r.age > g.tuoi_max) g.tuoi_max = r.age;
            g.tuoi_wsum += r.age * r.qty_instock;
            g.tuoi_wden += r.qty_instock;
            if (r.expired_date){
                if (!g.hsd_gan_nhat || new Date(r.expired_date) < new Date(g.hsd_gan_nhat)){
                    g.hsd_gan_nhat = r.expired_date;
                }
            }
            //no_sale: value trong tổ hợp (product, warehouse) có sold=0
            const swKey = `${r.product}|${r.warehouse_id}`;
            if ((sold_by_pw[swKey] || 0) <= 0) g.no_sale_val += r.value;
        }
        const sku_table = Object.values(sku_agg).map(g => ({
            sku: g.sku, ten: g.ten, dvt: g.dvt,
            giatri_ty: +(g.giatri / 1e9).toFixed(3),
            sl: Math.round(g.sl),
            n_lo: g.lots.size,
            kho: Array.from(g.kho).sort(),
            chu: Array.from(g.chu).sort(),
            tuoi_min: g.tuoi_min === Infinity ? 0 : Math.round(g.tuoi_min),
            tuoi_max: Math.round(g.tuoi_max),
            tuoi_wavg: g.tuoi_wden > 0 ? +(g.tuoi_wsum / g.tuoi_wden).toFixed(2) : 0,
            hsd_gan_nhat: g.hsd_gan_nhat ? moment(g.hsd_gan_nhat).format('DD/MM/YYYY') : null,
            no_sale_ty: +(g.no_sale_val / 1e9).toFixed(3),
        })).sort((a,b) => b.giatri_ty - a.giatri_ty);

        //--- E. SKU rủi ro kép (A/B/C/D) — flag theo product ---
        const sku_flags = {};
        const _ensure = (product, code, name) => {
            if (!sku_flags[product]){
                sku_flags[product] = {sku: code, ten: name, product,
                    flags: new Set(), kho: new Set(), val: 0};
            }
            return sku_flags[product];
        };
        for (const g of dead_groups){
            const f = _ensure(g.product, g.sku, g.ten);
            f.flags.add('A'); f.kho.add(g.warehouse);
        }
        for (const r of rows){
            const f = _ensure(r.product, r.code, r.name);
            f.val += r.value; //full value SKU (all rows)
            //B: đã hết hạn
            if (r.remaining_days != null && r.remaining_days < 0){ f.flags.add('B'); f.kho.add(r.warehouse_name); }
            //C: cận hạn
            if (r.remaining_days != null && r.remaining_days >= 0 && r.pctremain != null && r.pctremain < 70){
                f.flags.add('C'); f.kho.add(r.warehouse_name);
            }
            //D: tồn lâu
            if (r.age > 365){ f.flags.add('D'); f.kho.add(r.warehouse_name); }
        }
        //Điều chỉnh val cho đúng: tổng giá trị SKU
        for (const p in sku_flags){
            const s = sku_agg[p];
            if (s) sku_flags[p].val = s.giatri;
        }
        const multi_risk_sku = Object.values(sku_flags)
            .filter(f => f.flags.size >= 2)
            .map(f => ({
                sku: f.sku, ten: f.ten,
                n_flags: f.flags.size,
                flags: Array.from(f.flags).sort(),
                kho: Array.from(f.kho).sort(),
                val_ty: +(f.val / 1e9).toFixed(3),
            }))
            .sort((a,b) => b.n_flags - a.n_flags || b.val_ty - a.val_ty);
        const multi_risk_summary = {
            n: multi_risk_sku.length,
            n_total_sku: sku_set.size,
            n_all4: multi_risk_sku.filter(x => x.n_flags === 4).length,
        };

        //--- Số tháng bán hàng theo Kho ---
        //= giá trị tồn kho hiện tại / (giá trị bán trung bình 1 tháng của kho)
        //Ta có sale_rows là 1 tháng T-1. Cần giá bán → dùng price theo product từ base
        //(đơn giá TB của product = value / qty trên rows).
        const price_by_product = {};
        for (const r of rows){
            if (!price_by_product[r.product]){
                price_by_product[r.product] = {v: 0, q: 0};
            }
            price_by_product[r.product].v += r.value;
            price_by_product[r.product].q += r.qty_instock;
        }
        //Lấy giá PO cho các SP đã bán hết (không còn tồn) — dùng giá PO gần nhất của SP.
        const soldProductsNoStock = [...new Set(sale_rows
            .map(s => s.product)
            .filter(p => !price_by_product[p]))];
        const fallback_price = {};
        if (soldProductsNoStock.length > 0){
            try {
                const fbRows = await this._query(`
                    SELECT DISTINCT ON (l.product) l.product,
                        COALESCE(po.price * po.quantity / NULLIF(po.qty_base, 0), l.price, 0) AS price
                    FROM wh_inventory_line l
                    LEFT JOIN pu_order_line po ON l.order_line_id = po.id
                    WHERE l.product = ANY($1)
                    ORDER BY l.product, l.receive_date DESC NULLS LAST`,
                    [soldProductsNoStock]);
                for (const r of fbRows){
                    fallback_price[r.product] = parseFloat(r.price) || 0;
                }
            } catch(e){ console.log('[DBG fallback-price err]', e.message); }
        }
        const sold_val_by_wh = {};
        for (const s of sale_rows){
            const pp = price_by_product[s.product];
            let price = pp && pp.q > 0 ? pp.v / pp.q : 0;
            if (!price) price = fallback_price[s.product] || 0;
            const contrib = (parseFloat(s.sold) || 0) * price;
            sold_val_by_wh[s.warehouse] = (sold_val_by_wh[s.warehouse] || 0) + contrib;
        }
        //Bình quân giá trị bán 1 tháng = tổng bán 7 tháng / 7. Số tháng bán hàng = tồn / bình quân.
        const sothang_banhang = {};
        for (const k of by_kho){
            const wh_id = k.warehouse_id;
            const totalSold = sold_val_by_wh[wh_id] || 0;
            const avgMonthly = totalSold / SALE_MONTHS;
            sothang_banhang[k.Kho] = avgMonthly > 0 ? +(k._val / avgMonthly).toFixed(2) : null;
        }

        //--- Trend 6 tháng theo kho (T-5..T0) ---
        const trend6 = await this._trend_value_by_warehouse(as_of, {
            warehouse, owner, category, product, price_type,
            category_ids: catIds, category_exclude: catExclude,
        }, 6);
        //Shape: {months:['m0'..'m5'], month_labels, by_kho_month}
        //Nhãn: theo tháng dương lịch — 'T{month} (DD/MM)'. Tháng chốt hiển thị '(đến DD/MM)'.
        //Ví dụ: as_of 22/09/2026 → T4 (30/04), T5 (31/05), ..., T8 (31/08), T9 (đến 22/09).
        const trend_months = trend6.map((_, i) => `m${i}`);
        const trend_labels = {};
        const trend_by_kho = {};
        for (let i = 0; i < trend6.length; i++){
            const key = trend_months[i];
            const p = trend6[i];
            const asof_m = as_of.clone().subtract(trend6.length - 1 - i, 'months');
            const isLast = i === trend6.length - 1;
            const endOfMonth = isLast ? as_of : asof_m.clone().endOf('month');
            const monthNo = asof_m.month() + 1;
            trend_labels[key] = isLast
                ? `T${monthNo} (đến ${endOfMonth.format('DD/MM')})`
                : `T${monthNo} (${endOfMonth.format('DD/MM')})`;
            trend_by_kho[key] = {};
            for (const w of p.warehouses){
                trend_by_kho[key][w.name] = {
                    GiaTri_ty: +((parseFloat(w.value) || 0) / 1e9).toFixed(3),
                    warehouse_id: w.warehouse_id,
                };
            }
        }
        const kho_monthly_trend = {
            months: trend_months,
            month_labels: trend_labels,
            by_kho_month: trend_by_kho,
        };

        //--- Headline ---
        const worst_kho = kho_dead_ranking[0] || null;
        const worst_sku = top10_dead_sku[0] || null;
        const headline = {
            no_sale_pct: total_value ? +((no_sale_val / total_value) * 100).toFixed(1) : 0,
            no_sale_val_ty: +(no_sale_val / 1e9).toFixed(2),
            worst_kho: worst_kho ? worst_kho.Kho : null,
            worst_kho_pct: worst_kho ? worst_kho.DeadPct : 0,
            worst_kho_val: worst_kho ? worst_kho.Dead_ty : 0,
            worst_sku: worst_sku ? worst_sku.sku : null,
            worst_sku_ten: worst_sku ? worst_sku.ten : null,
            worst_sku_val: worst_sku ? worst_sku.no_sale_ty : 0,
            expired_val_ty: +(expired_val / 1e9).toFixed(3),
            expired_n,
        };

        //--- Overview object ---
        const overview = {
            total_val_ty: +(total_value / 1e9).toFixed(2),
            total_qty: Math.round(total_qty),
            n_sku: sku_set.size,
            n_lot: lot_keys.size,
            n_kho: kho_set.size,
            n_chu: chu_set.size,
            expired_val_ty: +(expired_val / 1e9).toFixed(3),
            expired_n,
            no_date_val_ty: +(no_date_val / 1e9).toFixed(3),
            no_date_n,
            no_sale_val_ty: +(no_sale_val / 1e9).toFixed(2),
            no_sale_n,
            no_sale_n_lot: dead_lot_keys.size,
            no_sale_n_groups_total,
            no_sale_pct: total_value ? +((no_sale_val / total_value) * 100).toFixed(1) : 0,
            old_stock_val_ty: +(old_val / 1e9).toFixed(3),
            old_stock_n: old_n,
            snapshot_date: as_of.format('DD/MM/YYYY'),
        };
        //Xoá trường phụ trợ _val trước khi trả về
        for (const k of by_kho){ delete k._val; }
        return {
            overview,
            headline,
            by_kho,
            by_chuhang,
            kho_chuhang_matrix,
            age_buckets,
            hsd_buckets,
            hsd_extra: {
                no_date_val_ty: overview.no_date_val_ty,
                no_date_n: overview.no_date_n,
                placeholder_val_ty: +(placeholder_val / 1e9).toFixed(3),
                placeholder_n: placeholder_n,
            },
            near_expiry_table: near_expiry_all,
            near_expiry_summary,
            ttk_buckets,
            high_ttk_table,
            ttk_lot_table: ttk_lot_rows.sort((a,b) => (b.giatri||0) - (a.giatri||0)),
            sku_table,
            kho_dead_ranking,
            top10_dead_sku,
            dead_sku_by_kho,
            expired_kho_ranking,
            top10_expired_lot,
            nearexp_kho_ranking,
            top10_nearexp_lot,
            old_kho_ranking,
            top10_old_sku,
            multi_risk_sku,
            multi_risk_summary,
            sothang_banhang,
            kho_monthly_trend,
        };
    }

    /**
     * Trend giá trị tồn kho theo Tổng kho, N tháng gần nhất tính đến `as_of`.
     * Mốc mỗi tháng = HẾT ngày cuối tháng đó (endOf('month')). Tháng chứa as_of dùng đúng as_of
     * để cột cuối cùng trùng với KPI hiện tại. Reuse pattern historical/non-historical:
     *  - Non-historical (mốc = today hoặc future): dùng qty_instock hiện tại.
     *  - Historical: dựng lại từ qty_base − đã xuất trước mốc.
     * Trả về: [{label:'MM/YYYY', warehouses:[{warehouse_id, name, value}], total}]
     */
    async _trend_value_by_warehouse(as_of, filters, count){
        const points = [];
        const today0 = moment().startOf('day');
        for (let i = count - 1; i >= 0; i--){
            let m = as_of.clone().subtract(i, 'months');
            //Tháng của as_of → dùng chính as_of để trùng KPI hiện tại; các tháng trước → cuối tháng.
            const endOfMonth = (i === 0) ? as_of.clone() : m.clone().endOf('month').startOf('day');
            points.push({label: m.format('MM/YYYY'), _asof: endOfMonth});
        }
        const results = await Promise.all(points.map(p => this._value_by_warehouse_at(p._asof, filters, today0)));
        return points.map((p, i) => {
            const warehouses = results[i];
            const total = warehouses.reduce((s, w) => s + (parseFloat(w.value) || 0), 0);
            return {label: p.label, warehouses, total};
        });
    }

    async _value_by_warehouse_at(as_of, filters, today0){
        const {warehouse, owner, category, product, price_type} = filters || {};
        const catIds = (filters && Array.isArray(filters.category_ids) && !(category > 0))
            ? filters.category_ids.map(x => parseInt(x)).filter(Boolean) : [];
        const catExclude = !!(filters && filters.category_exclude) && catIds.length > 0;
        const boundary = as_of.clone().add(1, 'day').toDate();
        const historical = as_of.isBefore(today0);
        let params = historical ? [3, boundary] : [3];
        let _domains = [];
        if (Array.isArray(warehouse) && warehouse.length > 0){
            _domains.push(['w.warehouse', 'IN', warehouse.map(x => x.id || x)]);
        }else if (warehouse > 0){ _domains.push(['w.warehouse', '=', warehouse]); }
        if (Array.isArray(owner) && owner.length > 0){
            _domains.push(['l.owner', 'IN', owner.map(x => x.id || x)]);
        }else if (owner > 0){ _domains.push(['l.owner', '=', owner]); }
        if (product > 0){ _domains.push(['l.product', '=', product]); }
        if (category > 0){
            _domains.push('|');
            _domains.push(['p.category_id', '=', category]);
            _domains.push(['c.ancestor_id', '=', category]);
        }
        let _where = this.db.utils.evalPrefix(_domains, params);
        let catClause = '';
        if (catIds.length){
            params.push(catIds);
            const idx = params.length;
            catClause = ` AND ${catExclude ? 'NOT ' : ''}(
                p.category_id = ANY($${idx})
                OR p.category_id IN (SELECT category_id FROM product_category_tree WHERE ancestor_id = ANY($${idx}))
            )`;
        }

        let po_join = '';
        let price_expr;
        if (price_type == 'po'){
            po_join = 'LEFT JOIN pu_order_line po ON l.order_line_id = po.id';
            price_expr = 'COALESCE(po.price * po.quantity / NULLIF(po.qty_base, 0), l.price, 0)';
        }else{
            price_expr = 'COALESCE(p.list_price, 0)';
        }
        let shipped_join = historical ? `
            LEFT JOIN LATERAL (
                SELECT SUM(o.quantity) as qty
                FROM wh_inventory_line_out o
                JOIN wh_inventory_line t1 ON t1.id = o.line
                WHERE o.line_source = l.id AND t1.ship_date < $2 AND t1.status <> 9
            ) sh ON TRUE` : '';
        let qty_expr = historical ? '(l.qty_base - COALESCE(sh.qty, 0))' : 'l.qty_instock';
        let stock_filter = historical
            ? 'l.receive_date < $2 AND l.last_instock_date >= $2'
            : 'l.qty_instock > 0';
        let having = historical ? `HAVING SUM(${qty_expr}) > 0` : '';

        const sql = `
        SELECT wh.id AS warehouse_id, wh.name AS name,
               SUM((${qty_expr}) * (${price_expr})) AS value
        FROM wh_inventory_line l
        JOIN wh_location w ON l.location = w.id
        JOIN wh_warehouse wh ON w.warehouse = wh.id
        JOIN product p ON l.product = p.id
        ${shipped_join}
        ${po_join}
        ${category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=${parseInt(category)}` : ''}
        WHERE l.status=$1 AND ${stock_filter} AND ${_where.text}${catClause}
        GROUP BY wh.id, wh.name
        ${having}`;
        return this._query(sql, params);
    }

    /**
     * Báo cáo tồn kho theo giá trị (theo lô).
     * Bỏ pivot theo kho: gộp SL/giá trị vào 1 bộ cột chung, lọc theo chủ hàng + kho.
     * Mỗi dòng = 1 lô (nhóm theo product + expired_date, cộng gộp qua các location/kho).
     *
     * Ngày chốt (args.date, mặc định hôm nay): tồn đếm đến HẾT ngày đó. Tuổi tồn, tuổi kho,
     * số tháng còn date và kỳ "số bán kỳ trước" (T-1 của ngày chốt) đều quy chiếu theo ngày này.
     *  - Ngày chốt là hôm nay hoặc tương lai: dùng thẳng l.qty_instock (nhanh, đúng số hiện tại).
     *  - Ngày chốt trong quá khứ: dựng lại tồn theo pattern instock_to_date
     *    (status=3 + receive_date < mốc + last_instock_date >= mốc, trừ phần đã xuất trước mốc).
     *    Lưu ý: hàng đang tạm giữ (status 9) chưa có ship_date nên không trừ được ở nhánh quá khứ,
     *    giống hệt instock_to_date / báo cáo XNT.
     *
     * Hai loại tuổi:
     *  - age (Tuổi tồn): tính từ ngày nhập kho ĐẦU TIÊN của lô — dòng gốc trỏ bởi l.batch_id.
     *  - age_wh (Tuổi kho): tính từ ngày nhập vào chính kho đang xét (l.receive_date).
     * Điều chuyển nội bộ giữ nguyên batch_id nên hai mốc này lệch nhau khi hàng đã chuyển kho.
     *
     * @param {*} args domains: {warehouse, owner, category, product, price_type: 'po'|'list', date}
     * @returns {items, meta}
     */
    async instock_value(args, opts){
        const {warehouse, owner, category, price_type, product} = args;
        //--- 0. Ngày chốt tồn ---
        let as_of = args.date ? moment(args.date) : moment();
        if (!as_of.isValid()) as_of = moment();
        as_of = as_of.startOf('day');
        //Mốc chặn = 00:00 ngày kế tiếp => "tính đến hết ngày as_of".
        const boundary = as_of.clone().add(1, 'day').toDate();
        const historical = as_of.isBefore(moment().startOf('day'));

        //--- 1. Tồn theo lô, cộng gộp qua location/kho ---
        //$1 = status, $2 = mốc chặn, $3 = ngày chốt (dùng cho phép trừ ngày).
        let params = [3, boundary, as_of.format('YYYY-MM-DD')]; //status = 3 (Đã nhận)
        let _domains = [];
        if (Array.isArray(warehouse) && warehouse.length > 0){
            _domains.push(['w.warehouse', 'IN', warehouse.map(w => w.id)]);
        }else if (warehouse > 0){
            _domains.push(['w.warehouse', '=', warehouse]);
        }
        if (Array.isArray(owner) && owner.length > 0){
            _domains.push(['l.owner', 'IN', owner.map(o => o.id)]);
        }else if (owner > 0){
            _domains.push(['l.owner', '=', owner]);
        }
        if (Array.isArray(product) && product.length){
            _domains.push(['l.product', 'IN', product.map(x => x.id || x)]);
        }else if (product > 0){
            _domains.push(['l.product', '=', product]);
        }
        if (category > 0){
            _domains.push('|');
            _domains.push(['p.category_id', '=', category]);
            _domains.push(['c.ancestor_id', '=', category]);
        }
        let _where = this.db.utils.evalPrefix(_domains, params);

        //đơn giá 1 đơn vị cơ bản: PO (giá nhập) hoặc niêm yết
        let po_join = '';
        let price_expr;
        if (price_type == 'po'){
            po_join = 'LEFT JOIN pu_order_line po ON l.order_line_id = po.id';
            price_expr = 'COALESCE(po.price * po.quantity / NULLIF(po.qty_base, 0), l.price, 0)';
        }else{
            price_expr = 'COALESCE(p.list_price, 0)';
        }

        //Số lượng tồn tại ngày chốt: hiện tại lấy thẳng qty_instock, quá khứ dựng lại từ lịch sử xuất.
        //LATERAL để phần đã xuất chỉ quét 1 lần/dòng dù qty_expr dùng lại ở SELECT lẫn HAVING.
        let shipped_join = historical ? `
        LEFT JOIN LATERAL (
            SELECT SUM(o.quantity) as qty
            FROM wh_inventory_line_out o
            JOIN wh_inventory_line t1 ON t1.id = o.line
            WHERE o.line_source = l.id AND t1.ship_date < $2 AND t1.status <> 9
        ) sh ON TRUE` : '';
        let qty_expr = historical
            ? '(l.qty_base - COALESCE(sh.qty, 0))'
            : 'l.qty_instock';
        //Dòng còn tồn tại thời điểm chốt.
        let stock_filter = historical
            ? 'l.receive_date < $2 AND l.last_instock_date >= $2'
            : 'l.receive_date < $2 AND l.qty_instock > 0';

        let sql = `
        SELECT
            l.product,
            p.code,
            p.name,
            p.items_per_box,
            l.expired_date,
            p.life_time as shelf_life,
            SUM(${qty_expr}) as qty_instock,
            SUM((${qty_expr}) * (${price_expr})) as value,
            MIN(l.receive_date) as receive_date,
            MIN(COALESCE(bl.receive_date, l.receive_date)) as first_receive_date,
            ($3::date - MIN(COALESCE(bl.receive_date, l.receive_date))::date) as age,
            ($3::date - MIN(l.receive_date)::date) as age_wh
        FROM wh_inventory_line l
        JOIN wh_location w ON l.location = w.id
        JOIN product p ON l.product = p.id
        LEFT JOIN wh_inventory_line bl ON l.batch_id = bl.id
        ${shipped_join}
        ${po_join}
        ${category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=${parseInt(category)}` : ''}
        WHERE l.status=$1 AND ${stock_filter} AND ${_where.text}
        GROUP BY l.product, p.code, p.name, p.items_per_box, p.life_time, l.expired_date
        HAVING SUM(${qty_expr}) > 0
        ORDER BY p.code, l.expired_date`;
        let rows = await this._query(sql, params);

        //--- 2. Số bán kỳ trước theo mã: tháng liền trước ngày chốt (T-1) ---
        let sale_start = as_of.clone().subtract(1, 'month').startOf('month').toDate();
        let sale_end = as_of.clone().subtract(1, 'month').endOf('month').toDate();
        let sparams = [sale_start, sale_end];
        let s_domains = [];
        if (Array.isArray(warehouse) && warehouse.length > 0){
            s_domains.push(['sw.warehouse', 'IN', warehouse.map(w => w.id)]);
        }else if (warehouse > 0){
            s_domains.push(['sw.warehouse', '=', warehouse]);
        }
        if (Array.isArray(owner) && owner.length > 0){
            s_domains.push(['si.owner', 'IN', owner.map(o => o.id)]);
        }else if (owner > 0){
            s_domains.push(['si.owner', '=', owner]);
        }
        if (Array.isArray(product) && product.length){
            s_domains.push(['si.product', 'IN', product.map(x => x.id || x)]);
        }else if (product > 0){
            s_domains.push(['si.product', '=', product]);
        }
        let s_where = this.db.utils.evalPrefix(s_domains, sparams);
        //Nguồn số bán = phiếu xuất bán (wh_inventory type=20), lấy đúng sản phẩm trên phiếu.
        //Combo thường đã được tách thành phần khi tạo yêu cầu xuất kho (create_request).
        //Phiếu nào còn để nguyên combo sẽ đếm ở mức combo (coi là vấn đề dữ liệu / luồng riêng).
        let sale_sql = `
        SELECT si.product, SUM(so.quantity) as sold
        FROM wh_inventory_line si
        JOIN wh_inventory st ON si.inventory = st.id
        JOIN wh_location sw ON si.loc_from = sw.id
        JOIN wh_inventory_line_out so ON si.id = so.line
        WHERE st.type = 20 AND si.ship_date >= $1 AND si.ship_date <= $2 AND si.status IN (2, 3) AND ${s_where.text}
        GROUP BY si.product`;
        let sale_rows = await this._query(sale_sql, sparams);
        let sold_by_product = {};
        for(let s of sale_rows){
            sold_by_product[s.product] = parseFloat(s.sold) || 0;
        }

        //--- 3. Ghép: đơn giá bình quân, SL thùng, số tháng còn date, doanh số (dòng đầu mỗi mã) ---
        let total_instock = {};
        for(let r of rows){
            total_instock[r.product] = (total_instock[r.product] || 0) + (parseFloat(r.qty_instock) || 0);
        }
        let seen = {};
        for(let r of rows){
            let qty = parseFloat(r.qty_instock) || 0;
            let value = parseFloat(r.value) || 0;
            r.qty_instock = qty;
            r.value = value;
            r.unit_price = qty > 0 ? value / qty : 0;
            r.qty_box = r.items_per_box > 0 ? qty / r.items_per_box : 0;
            r.months_to_expire = r.expired_date
                ? moment(r.expired_date).diff(as_of, 'months', true) : null;
            //Thời hạn sử dụng (tháng) khai báo trên sản phẩm; chưa khai báo thì để trống.
            r.shelf_life = r.shelf_life > 0 ? parseInt(r.shelf_life) : null;
            if (!seen[r.product]){
                seen[r.product] = true;
                r.first = true;
                let sold = sold_by_product[r.product] || 0;
                r.sold = sold;
                r.months_of_stock = sold > 0 ? (total_instock[r.product] / sold) : null;
            }else{
                r.first = false;
                r.sold = null;
                r.months_of_stock = null;
            }
        }
        return {
            items: rows,
            meta: {
                total: rows.length,
                date: as_of.format('YYYY-MM-DD'),
                sale_period: as_of.clone().subtract(1, 'month').format('MM/YYYY'),
            }
        };
    }

    /**
     * Ton kho tinh den thoi diem
     */
    async instock_to_date(args){
        //warehouse, start, owner, category, combo
        const {
            warehouse, start, owner, category, combo,
            exclude_types
        } = args; 
        //status = 9: Proposal
        let domains = [
            ['lo.warehouse', '=', warehouse],
            ['l.receive_date', '<', start],
            ['l.last_instock_date', '>=', start, 'date'],
            ['l.status', '=', 3],
        ]
        if (args.product > 0){
            domains.push(['l.product', '=', args.product]);
        }
        if (Array.isArray(owner) && owner.length > 0){
            domains.push(['l.owner', 'IN', owner.map(o => o.id)]);
        }else if (owner > 0){
            domains.push(['l.owner', '=', owner]);
        }
        let joins = [
            'JOIN wh_location lo ON l.location = lo.id',
            'JOIN product p ON l.product = p.id',
        ];
        if (category > 0){
            domains.push('|')
            domains.push(['p.category_id', '=', category]);
            domains.push(['c.ancestor_id', '=', category]);
            joins.push(`LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id = ${parseInt(category)}`);
        }
        if (combo == 1){
            //loc san pham combo
            domains.push(['p.is_combo', '=', true])
        }else if (combo == 2){
            //loc san pham la thanh phan cua combo
            joins.push(`LEFT JOIN vw_product_combo_item pc ON p.id = pc.item`);
            domains.push(['pc.item', '<>', null]);
        }
        if (Array.isArray(exclude_types) && exclude_types.length > 0){
            joins.push('JOIN wh_inventory inv ON l.inventory = inv.id');
            for(let t of exclude_types){
                domains.push(['inv.type', '<>', t]);
            }
        }
        let _where = this.db.utils.evalPrefix(domains);
        let sql = `SELECT 
            p.id as product, 
            p.list_price as price,
            SUM(l.qty_base - COALESCE((
                SELECT SUM(o.quantity)
                FROM wh_inventory_line_out o
                JOIN wh_inventory_line t1 ON t1.id = o.line
                WHERE o.line_source = l.id
                AND t1.ship_date < $${_where.named.date} AND t1.status <> 9
            ), 0)) AS quantity
        FROM wh_inventory_line l
        ${joins.join('\n')} 
        WHERE ${_where.text}
        GROUP BY p.id;`;
        this.log.debug({sql, values: _where.values}, "sql ton dau");
        let rs = await this.pool.query({text: sql, values: _where.values});
        return rs.rows;
    }

    async inventory_between(args){
        //warehouse, start, end, owner, category, combo
        const {
            warehouse, start: from, end: to, owner, category, combo,
            exclude_types
        } = args;
        let domains = [];
        if (args.product > 0){
            domains.push(['i.product', '=', args.product]);
        }
        if (Array.isArray(owner) && owner.length > 0){
            domains.push(['i.owner', 'IN', owner.map(o => o.id)]);
        }else if (owner > 0){
            domains.push(['i.owner', '=', owner]);
        }
        if (category > 0){
            domains.push('|')
            domains.push(['p.category_id', '=', category, 'category']);
            domains.push(['c.ancestor_id', '=', category]);
        }
        let combo_join = '';
        if (combo == 1){
            //loc san pham combo
            domains.push(['p.is_combo', '=', true])
        }else if (combo == 2){
            //loc san pham la thanh phan cua combo
            combo_join = `LEFT JOIN vw_product_combo_item pc ON p.id = pc.item`
            domains.push(['pc.item', '<>', null])
        }

        if (Array.isArray(exclude_types) && exclude_types.length > 0){
            combo_join += 'JOIN wh_inventory inv ON i.inventory = inv.id';
            for(let t of exclude_types){
                domains.push(['inv.type', '<>', t]);
            }
        } 

        let params = [warehouse, from, to]
        let _where = this.db.utils.evalPrefix(domains, params);

        let query_in = {
            text: `SELECT i.product, i.issue_code, SUM(i.qty_approved) as quantity, MAX(p.list_price) as list_price 
            FROM wh_inventory_line i 
            JOIN wh_location l ON i.location = l.id
            JOIN product p ON i.product = p.id
            ${combo_join}
            ${ category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$${_where.named.category}` : ''}
            WHERE l.warehouse=$1 AND i.receive_date >= $2 AND i.receive_date <= $3 AND i.status=3 AND ${_where.text}
            GROUP BY i.product, i.issue_code
            UNION
            SELECT i.product, i.issue_code, SUM(-i.qty_approved) as quantity, MAX(p.list_price) as list_price
            FROM wh_inventory_line i 
            JOIN wh_location l ON i.loc_from = l.id
            JOIN product p ON i.product = p.id
            ${combo_join}
            ${ category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$${_where.named.category}` : ''}
            WHERE l.warehouse=$1 AND i.ship_date >= $2 AND i.ship_date <= $3 AND (i.status=3 OR i.status=2) AND ${_where.text}
            GROUP BY i.product, i.issue_code
            `,
            values: params
        }
        this.log.debug({query_in}, "sql trong ky");
        let rs = await this.pool.query(query_in);
        return rs.rows;
    }

    /**
     * Đếm hàng chờ xuất kho
     */
    async count_pending(args){
        //warehouse, end, owner, category, combo
        const {
            warehouse, end: date, owner, category, combo,
            exclude_types
        } = args;
        //status = 9: Proposal
        let domains = [
            ['l.source', '=', warehouse],
            ['l.status', '<', 22], //trang thai truoc "Da xuat kho"
            '|', ['i.status', '=', 1],
            '|', ['i.status', '=', 11], ['i.status', '=', 9] //moi hoac cho xuat kho hoac tam giu
        ]
        if (args.product > 0){
            domains.push(['i.product', '=', args.product]);
        }
        if (Array.isArray(owner) && owner.length > 0){
            domains.push(['i.owner', 'IN', owner.map(o => o.id)]);
        }else if (owner > 0){
            domains.push(['i.owner', '=', owner]);
        }
        if (category > 0){
            domains.push('|')
            domains.push(['p.category_id', '=', category, 'category']);
            domains.push(['c.ancestor_id', '=', category]);
        }
        let combo_join = '';
        if (combo == 1){
            //loc san pham combo
            domains.push(['p.is_combo', '=', true])
        }else if (combo == 2){
            //loc san pham la thanh phan cua combo
            combo_join = `LEFT JOIN vw_product_combo_item pc ON p.id = pc.item`
            domains.push(['pc.item', '<>', null])
        }

        if (Array.isArray(exclude_types) && exclude_types.length > 0){
            for(let t of exclude_types){
                domains.push(['l.type', '<>', t]);
            }
        } 

        //do chua xuat kho nen khong co location de ma join. phai join theo inv de lay kho xuat
        let _where = this.db.utils.evalPrefix(domains, []);
        let sql = `SELECT i.product, SUM(qty_base) as quantity
        FROM 
        wh_inventory_line i 
        JOIN wh_inventory l ON i.inventory = l.id
        JOIN product p ON i.product = p.id
        ${combo_join}
        ${ category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$${_where.named.category}` : '' }
        WHERE ${_where.text}
        GROUP BY i.product`;
        this.log.debug({text: sql, values: _where.values}, "sql pending");
        let rs = await this.pool.query({text: sql, values: _where.values});
        return rs.rows;
    }

    _demo_instock_dashboard(){
        //Dữ liệu mẫu để review UI. Cover đủ mọi case: bucket rỗng, tuổi cao, HSD gần, không bán…
        const warehouses = [
            {id: 1, name: 'Kho Hà Nội'},
            {id: 2, name: 'Kho Đà Nẵng'},
            {id: 3, name: 'Kho HCM'},
        ];
        const owners = [
            {id: 10, name: 'BTNet'},
            {id: 11, name: 'BTCom'},
            {id: 12, name: 'VILACO'},
        ];
        const products = [
            {code: 'SP001', name: 'Dầu ăn Cái Lân 1L',        unit: 'Chai', life_time: 24},
            {code: 'SP002', name: 'Bánh Lu 180g',              unit: 'Hộp', life_time: 12},
            {code: 'SP003', name: 'Nước mắm Nam Ngư 900ml',    unit: 'Chai', life_time: 36},
            {code: 'SP004', name: 'Kẹo Alpenliebe 100g',       unit: 'Gói', life_time: 18},
            {code: 'SP005', name: 'Sữa TH True Milk 180ml',    unit: 'Hộp', life_time: 6},
            {code: 'SP006', name: 'Combo dầu ăn 5L',           unit: 'Bộ', life_time: null},
            {code: 'SP007', name: 'Mì Hảo Hảo tôm chua 75g',   unit: 'Gói', life_time: 6},
            {code: 'SP008', name: 'Nước ngọt Coca 330ml',      unit: 'Lon', life_time: 12},
        ];
        //by_warehouse
        const by_warehouse = warehouses.map((w, i) => ({
            warehouse: w.name, warehouse_id: w.id,
            sku: [24, 18, 32][i],
            qty: [12800, 7400, 21500][i],
            value: [8_500_000_000, 4_200_000_000, 14_700_000_000][i],
        }));
        //by_owner + matrix
        const by_owner = owners.map((o, i) => ({
            owner: o.name, owner_id: o.id,
            value: [11_200_000_000, 9_800_000_000, 6_400_000_000][i],
        }));
        const matrix_owner_cols = owners.map(o => ({name: o.name, id: o.id}));
        const matrix_rows = warehouses.map((w, wi) => {
            let vals = [
                [4_500_000_000, 2_800_000_000, 1_200_000_000],
                [2_200_000_000, 1_400_000_000,   600_000_000],
                [4_500_000_000, 5_600_000_000, 4_600_000_000],
            ][wi];
            let obj = {};
            owners.forEach((o, oi) => obj[o.name] = vals[oi]);
            return {warehouse: w.name, warehouse_id: w.id, values: obj, total: vals.reduce((a,b)=>a+b,0)};
        });
        //age: mỗi SP có 1-3 lô, tuổi trải rộng để chart & tree phong phú
        const now = new Date();
        const daysAgo = d => new Date(now.getTime() - d*86400000).toISOString();
        const daysAhead = d => new Date(now.getTime() + d*86400000).toISOString();
        const age_details = [
            {code:'SP001', name:products[0].name, unit_name:'Chai', warehouse:'Kho Hà Nội', warehouse_id:1,
             batch_ids:[1001,1015], batch_ids_text:'1001, 1015', qty:1200, receive_date:daysAgo(120), age:120, lot_count:2,
             lots:[
               {batch_id:1001, receive_date:daysAgo(120), expired_date:daysAhead(600), age:120, qty:800},
               {batch_id:1015, receive_date:daysAgo(45),  expired_date:daysAhead(675), age:45,  qty:400},
             ]},
            {code:'SP001', name:products[0].name, unit_name:'Chai', warehouse:'Kho HCM', warehouse_id:3,
             batch_ids:[1042], batch_ids_text:'1042', qty:600, receive_date:daysAgo(75), age:75, lot_count:1, lots:[
               {batch_id:1042, receive_date:daysAgo(75), expired_date:daysAhead(645), age:75, qty:600}
             ]},
            {code:'SP002', name:products[1].name, unit_name:'Hộp', warehouse:'Kho Đà Nẵng', warehouse_id:2,
             batch_ids:[2003,2018,2022], batch_ids_text:'2003, 2018, 2022', qty:850, receive_date:daysAgo(200), age:200, lot_count:3,
             lots:[
               {batch_id:2003, receive_date:daysAgo(200), expired_date:daysAhead(160), age:200, qty:200},
               {batch_id:2018, receive_date:daysAgo(90),  expired_date:daysAhead(270), age:90,  qty:400},
               {batch_id:2022, receive_date:daysAgo(20),  expired_date:daysAhead(340), age:20,  qty:250},
             ]},
            {code:'SP003', name:products[2].name, unit_name:'Chai', warehouse:'Kho Hà Nội', warehouse_id:1,
             batch_ids:[3001], batch_ids_text:'3001', qty:400, receive_date:daysAgo(15), age:15, lot_count:1, lots:[
               {batch_id:3001, receive_date:daysAgo(15), expired_date:daysAhead(1065), age:15, qty:400}
             ]},
            {code:'SP004', name:products[3].name, unit_name:'Gói', warehouse:'Kho HCM', warehouse_id:3,
             batch_ids:[4009,4012], batch_ids_text:'4009, 4012', qty:5000, receive_date:daysAgo(65), age:65, lot_count:2, lots:[
               {batch_id:4009, receive_date:daysAgo(65), expired_date:daysAhead(475), age:65, qty:3000},
               {batch_id:4012, receive_date:daysAgo(30), expired_date:daysAhead(510), age:30, qty:2000},
             ]},
            {code:'SP005', name:products[4].name, unit_name:'Hộp', warehouse:'Kho HCM', warehouse_id:3,
             batch_ids:[5030], batch_ids_text:'5030', qty:120, receive_date:daysAgo(150), age:150, lot_count:1, lots:[
               {batch_id:5030, receive_date:daysAgo(150), expired_date:daysAhead(30), age:150, qty:120}
             ]},
            {code:'SP007', name:products[6].name, unit_name:'Gói', warehouse:'Kho Đà Nẵng', warehouse_id:2,
             batch_ids:[7001,7014], batch_ids_text:'7001, 7014', qty:2400, receive_date:daysAgo(95), age:95, lot_count:2, lots:[
               {batch_id:7001, receive_date:daysAgo(95), expired_date:daysAhead(85), age:95, qty:1200},
               {batch_id:7014, receive_date:daysAgo(25), expired_date:daysAhead(155), age:25, qty:1200},
             ]},
        ];
        //age buckets — đếm distinct SP theo tuổi lô cũ nhất (giống logic thật)
        const age_buckets = [
            {label:'0-30 ngày', count: 0},
            {label:'31-60 ngày', count: 0},
            {label:'61-90 ngày', count: 0},
            {label:'>90 ngày', count: 0},
        ];
        const productOldest = {};
        age_details.forEach(g => {
            let prev = productOldest[g.code];
            if (prev == null || g.age > prev) productOldest[g.code] = g.age;
        });
        Object.values(productOldest).forEach(a => {
            if (a <= 30) age_buckets[0].count++;
            else if (a <= 60) age_buckets[1].count++;
            else if (a <= 90) age_buckets[2].count++;
            else age_buckets[3].count++;
        });
        //expiry — mỗi SKU 1 dòng, chọn HSD sớm nhất từ các lô
        //Demo: mỗi SKU 1-3 lô để test tree expand.
        const calcRatioDemo = (d, sl) => {
            if (!sl || sl <= 0) return null;
            let r = 1 - (d / (sl * 30));
            if (r < 0) r = 0; if (r > 1) r = 1;
            return r;
        };
        const expiry_details_raw = [
            {code:'SP005', name:products[4].name, owner:'BTNet', warehouse:'Kho HCM',      expired_date:daysAhead(30),  remaining_days:30,  qty:120,  shelf_life_months:6,
             lots:[
               {batch_id:5030, expired_date:daysAhead(30), remaining_days:30, qty:120},
             ]},
            {code:'SP007', name:products[6].name, owner:'BTCom', warehouse:'Kho Đà Nẵng',  expired_date:daysAhead(85),  remaining_days:85,  qty:2400, shelf_life_months:6,
             lots:[
               {batch_id:7001, expired_date:daysAhead(85),  remaining_days:85,  qty:1200},
               {batch_id:7014, expired_date:daysAhead(155), remaining_days:155, qty:1200},
             ]},
            {code:'SP002', name:products[1].name, owner:'BTCom', warehouse:'Kho Đà Nẵng',  expired_date:daysAhead(160), remaining_days:160, qty:850,  shelf_life_months:12,
             lots:[
               {batch_id:2003, expired_date:daysAhead(160), remaining_days:160, qty:200},
               {batch_id:2018, expired_date:daysAhead(270), remaining_days:270, qty:400},
               {batch_id:2022, expired_date:daysAhead(340), remaining_days:340, qty:250},
             ]},
            {code:'SP008', name:products[7].name, owner:'BTNet', warehouse:'Kho HCM',      expired_date:daysAhead(-5),  remaining_days:-5,  qty:60,   shelf_life_months:12,
             lots:[
               {batch_id:8090, expired_date:daysAhead(-5), remaining_days:-5, qty:60},
             ]},
            {code:'SP004', name:products[3].name, owner:'VILACO',warehouse:'Kho HCM',      expired_date:daysAhead(475), remaining_days:475, qty:5000, shelf_life_months:18,
             lots:[
               {batch_id:4009, expired_date:daysAhead(475), remaining_days:475, qty:3000},
               {batch_id:4012, expired_date:daysAhead(510), remaining_days:510, qty:2000},
             ]},
            {code:'SP001', name:products[0].name, owner:'BTNet', warehouse:'Kho Hà Nội',   expired_date:daysAhead(600), remaining_days:600, qty:1800, shelf_life_months:24,
             lots:[
               {batch_id:1001, expired_date:daysAhead(600), remaining_days:600, qty:800},
               {batch_id:1015, expired_date:daysAhead(675), remaining_days:675, qty:400},
               {batch_id:1042, expired_date:daysAhead(645), remaining_days:645, qty:600},
             ]},
            {code:'SP003', name:products[2].name, owner:'BTCom', warehouse:'Kho Hà Nội',   expired_date:daysAhead(1065),remaining_days:1065,qty:400,  shelf_life_months:36,
             lots:[
               {batch_id:3001, expired_date:daysAhead(1065), remaining_days:1065, qty:400},
             ]},
            {code:'SP006', name:products[5].name, owner:'VILACO',warehouse:'Kho HCM',      expired_date:daysAhead(210), remaining_days:210, qty:80,   shelf_life_months:null,
             lots:[
               {batch_id:6001, expired_date:daysAhead(210), remaining_days:210, qty:80},
             ]},
        ];
        const expiry_details = expiry_details_raw.map(g => Object.assign({}, g, {
            ratio: calcRatioDemo(g.remaining_days, g.shelf_life_months),
            batch_ids: g.lots.map(l => l.batch_id),
            batch_ids_text: g.lots.map(l => l.batch_id).join(', '),
            lot_count: g.lots.length,
            lots: g.lots.map(l => Object.assign({}, l, {ratio: calcRatioDemo(l.remaining_days, g.shelf_life_months)})),
        })).sort((a,b) => a.remaining_days - b.remaining_days);
        const expiry_buckets = [
            {label:'Đã hết hạn', count:0},
            {label:'≤30 ngày', count:0},
            {label:'>30-60 ngày', count:0},
            {label:'>60-90 ngày', count:0},
            {label:'>3-6 tháng', count:0},
            {label:'>6 tháng', count:0},
        ];
        expiry_details.forEach(g => {
            let d = g.remaining_days;
            if (d < 0) expiry_buckets[0].count++;
            else if (d <= 30) expiry_buckets[1].count++;
            else if (d <= 60) expiry_buckets[2].count++;
            else if (d <= 90) expiry_buckets[3].count++;
            else if (d <= 180) expiry_buckets[4].count++;
            else expiry_buckets[5].count++;
        });
        //cover
        const cover_details = [
            {code:'SP001', name:products[0].name, unit_name:'Chai', owner:'BTNet',  warehouse:'Kho Hà Nội',   qty:1200, sold: 5200, months_of_stock: 1200/5200,  value: 720_000_000},
            {code:'SP002', name:products[1].name, unit_name:'Hộp',  owner:'BTCom',  warehouse:'Kho Đà Nẵng', qty:850,  sold: 2100, months_of_stock: 850/2100,   value: 340_000_000},
            {code:'SP003', name:products[2].name, unit_name:'Chai', owner:'BTCom',  warehouse:'Kho Hà Nội',   qty:400,  sold: 100,  months_of_stock: 400/100,    value: 96_000_000},
            {code:'SP004', name:products[3].name, unit_name:'Gói',  owner:'VILACO', warehouse:'Kho HCM',      qty:5000, sold: 12000,months_of_stock: 5000/12000, value: 250_000_000},
            {code:'SP005', name:products[4].name, unit_name:'Hộp',  owner:'BTNet',  warehouse:'Kho HCM',      qty:120,  sold: 480,  months_of_stock: 120/480,    value: 4_800_000},
            {code:'SP006', name:products[5].name, unit_name:'Bộ',   owner:'VILACO', warehouse:'Kho HCM',      qty:80,   sold: 0,    months_of_stock: null,       value: 60_000_000},
            {code:'SP007', name:products[6].name, unit_name:'Gói',  owner:'BTCom',  warehouse:'Kho Đà Nẵng', qty:2400, sold: 8000, months_of_stock: 2400/8000,  value: 12_000_000},
            {code:'SP008', name:products[7].name, unit_name:'Lon',  owner:'BTNet',  warehouse:'Kho HCM',      qty:60,   sold: 0,    months_of_stock: null,       value: 780_000},
        ];
        const cover_buckets = [
            {label:'≤0.3 tháng', sku:0, value:0},
            {label:'0.3-0.5 tháng', sku:0, value:0},
            {label:'0.5-1 tháng', sku:0, value:0},
            {label:'1-3 tháng', sku:0, value:0},
            {label:'>3 tháng', sku:0, value:0},
            {label:'∞ (Không bán)', sku:0, value:0},
        ];
        cover_details.forEach(c => {
            let m = c.months_of_stock;
            if (m == null){ cover_buckets[5].sku++; cover_buckets[5].value += c.value; return; }
            if (m <= 0.3){ cover_buckets[0].sku++; cover_buckets[0].value += c.value; }
            else if (m <= 0.5){ cover_buckets[1].sku++; cover_buckets[1].value += c.value; }
            else if (m <= 1){ cover_buckets[2].sku++; cover_buckets[2].value += c.value; }
            else if (m <= 3){ cover_buckets[3].sku++; cover_buckets[3].value += c.value; }
            else { cover_buckets[4].sku++; cover_buckets[4].value += c.value; }
        });
        //Trend demo — 6 tháng gần nhất, số cố định (kể câu chuyện: tăng đều rồi dip nhẹ tháng cuối).
        //Ma trận [tháng][kho] tính bằng tỷ VND để dễ đọc, sau đó × 1e9.
        const trendMatrix = [
            //  HN    ĐN    HCM
            [ 6.5,  3.4, 11.2 ], //T-5
            [ 7.1,  3.8, 12.0 ], //T-4
            [ 7.8,  3.9, 12.9 ], //T-3
            [ 8.2,  4.1, 13.6 ], //T-2
            [ 8.7,  4.4, 14.2 ], //T-1
            [ 8.5,  4.2, 14.7 ], //T0 (khớp KPI hiện tại: 8.5 + 4.2 + 14.7 = 27.4 tỷ)
        ];
        const trendMonths = [];
        const now2 = new Date();
        for (let i = 5; i >= 0; i--){
            const d = new Date(now2.getFullYear(), now2.getMonth() - i, 1);
            const label = String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear();
            const rowIdx = 5 - i;
            const row = trendMatrix[rowIdx];
            const perWh = by_warehouse.map((w, wi) => ({
                warehouse_id: w.warehouse_id,
                name: w.warehouse,
                value: Math.round(row[wi] * 1e9),
            }));
            trendMonths.push({
                label, warehouses: perWh,
                total: perWh.reduce((s, x) => s + x.value, 0),
            });
        }
        return {
            kpis: {
                total_value: by_warehouse.reduce((s,w) => s + w.value, 0),
                total_qty:   by_warehouse.reduce((s,w) => s + w.qty, 0),
                sku_active:  products.length,
                expired_sku: 1,
            },
            by_warehouse,
            by_owner,
            matrix: {owners: matrix_owner_cols, rows: matrix_rows, total: by_warehouse.reduce((s,w)=>s+w.value,0)},
            age_buckets, age_details,
            expiry_buckets, expiry_details,
            cover_buckets, cover_details,
            trend: trendMonths,
        };
    }

    async _query(text, params){
        let rs = await this.pool.query({
            text, values: params
        });
        return rs.rows;
    }
    async _read_for_print(domains, opts, req){
        const Product = this.db.getModel('product');
        const Warehouse = this.db.getModel('wh.warehouse');
        let names = [];
        let warehouse = parseInt(req.query.warehouse);
        let wh = {};
        if (warehouse){
            wh = await Warehouse.findById(warehouse);
            names.push(wh.code);
        }
        if (req.query.storer){
            req.query.owner = req.query.storer;
        }
        let owner = 0;
        let own = {};
        
        if (Array.isArray(req.query.owner) && req.query.owner.length > 0){
            //vi truyen qua query
            owner = req.query.owner.map(o => {
                return {
                    id: o
                }
            });
        }else if(!isNaN(req.query.owner) && req.query.owner > 0) {
            owner = parseInt(req.query.owner);
            const Storer = this.db.getModel('wh.storer', this.context);
            own = await Storer.findById(owner);
            names.push(owner);
        }
        names.push(moment().unix());

        if (req.query.id == 'stockcard'){
            let result = await this.stock_card(req.query);
            return [{
                items: result.items,
                warehouse: wh,
                name: names.join('-'), //use to create file name
            }];
        }

        if (opts.xnt){
            let args = req.query;
            args.owner = owner;
            if (req.query.exclude_types){
                args.exclude_types = args.exclude_types.split('-').map(t => parseInt(t));
            }
            let {warehouse, start, end} = args;
            if (!warehouse || !start || !end){
                return [{
                    items: []
                }]
            }
            start = moment.unix(start).toDate();
            args.start = start;
            //phai goi endOf day vi thời gian tính đến milliseconds.
            end = moment.unix(end).endOf('day').toDate();
            args.end = end;
            let pre = await this.instock_to_date(args);
            let bet = await this.inventory_between(args);
            let pending = await this.count_pending(args);

            let result = {};
            for(let line of pre){
                result[line.product] = { 
                    product: line.product, 
                    before: line.quantity, 
                    inbound: 0, 
                    outbound: 0, 
                    pending: 0,
                    outbound_promotion: 0,
                    after: line.quantity};
            }
            for(let line of bet){
                if (!result[line.product]){
                    result[line.product] = {
                        product: line.product, 
                        before: 0, 
                        inbound: 0, 
                        outbound: 0,
                        outbound_promotion: 0, 
                        pending: 0,
                        after: 0}
                }
                let r = result[line.product];
                if (line.quantity > 0){
                    r.inbound += line.quantity;
                }else{
                    r.outbound += line.quantity * -1;
                    if (line.issue_code == 1){
                        r.outbound_promotion += line.quantity * -1;
                    }
                }
                r.after = r.before + r.inbound - r.outbound;
            }
            for(let line of pending){
                if (result[line.product]){
                    result[line.product].pending = line.quantity;
                }
            }
            let items = Object.values(result);
            //lay ten, ma va don vi tinh
            
            for(let item of items){
                let product = await Product.findById(item.product);
                item.product = product;
                item.unit = await Product.get_base_unit(product.id);
            }
            return [{
                start,
                end,
                items,
                warehouse_name: wh.name,
                name: names.join("-"),
            }]
        }
        
        let params = [3];
        let _domains = [];
        if (warehouse){
            _domains.push(['w.warehouse', '=', warehouse]);
        }
        if (owner > 0){
            _domains.push(['l.owner', '=', owner]);
        }
        if (req.query.location){
            _domains.push(['w.code', 'STARTS', req.query.location]);
        }
        if (req.query.product){
            _domains.push(['l.product', '=', parseInt(req.query.product)]);
        }
        if (req.query.category){
            _domains.push('|');
            _domains.push(['p.category_id', '=', parseInt(req.query.category)]);
            _domains.push(['c.ancestor_id', '=', parseInt(req.query.category)]);
        }
        let _where = this.db.utils.evalPrefix(_domains, params);
        let sql = `
        WITH l AS (
            SELECT l.owner, l.product, l.location, l.expired_date, SUM(l.qty_instock) as qty_instock 
            FROM wh_inventory_line l 
            WHERE l.qty_instock > 0 AND l.status=$1
            GROUP BY l.owner, l.product, l.location, l.expired_date
            )
        SELECT 
            l.product, p.name, p.code, qty_instock, l.expired_date, w.code as location, s.name as owner,
            p.list_price,
            wh.name as warehouse,
            wh.code as warehouse_code
        FROM l
        JOIN wh_location w ON l.location = w.id
        JOIN wh_warehouse wh ON w.warehouse = wh.id
        LEFT JOIN product p ON l.product=p.id
        ${req.query.category ? 'LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$2' : ''}
        LEFT JOIN wh_storer s ON s.id = l.owner
        WHERE ${_where.text} 
        ORDER BY l.product, l.expired_date`;

        let rows = await this._query(sql, params);
        let cached = {};
        for(let row of rows){
            if (!cached[row.product]){
                cached[row.product] = await Product.get_base_unit(row.product);    
            }
            row.unit = cached[row.product];
        }
        
        return [{
            items: rows,
            warehouse: wh,
            name: names.join('-'), //use to create file name
        }];
    }
    async by_expires(args, opts){
        const {
            warehouse, 
            product, 
            location, 
            storer, 
            category,
            combo,
        } = args;
        let limit = opts.perpage || 20;
        let page = opts.page || 1;
        let offset = (page - 1) * limit;

        let sql = ''
        let params = [3];
        if (product > 0){
            params.push(product);
        }
        let _domains = [];
        if (location){
            _domains.push(['w.code', 'STARTS', location])
        }
        if (storer){
            _domains.push(['l.owner', '=', storer]);
        }
        if (warehouse){
            _domains.push(['w.warehouse', '=', warehouse]);
        }
        if (category > 0){
            _domains.push('|');
            _domains.push(['p.category_id', '=', category]);
            _domains.push(['c.ancestor_id', '=', category]);
        }

        let combo_join = '';
        if (combo == 1){
            //loc san pham combo
            _domains.push(['p.is_combo', '=', true])
        }else if (combo == 2){
            //loc san pham la thanh phan cua combo
            combo_join = `LEFT JOIN vw_product_combo_item pc ON p.id = pc.item`
            _domains.push(['pc.item', '<>', null])
        }

        let _where = this.db.utils.evalPrefix(_domains, params);
        if (args.by_location == true){
            sql = `
            WITH l AS (
                SELECT l.owner, l.product, l.location, l.expired_date, SUM(l.qty_instock) as qty_instock 
                FROM wh_inventory_line l 
                WHERE l.qty_instock > 0 AND l.status=$1 ${product > 0 ? ' AND l.product = $2': ''}
                GROUP BY l.owner, l.product, l.location, l.expired_date
                )
            SELECT 
                l.product, p.name, p.code, qty_instock, l.expired_date, w.code as location, w.warehouse, s.name as owner 
            FROM l
            JOIN wh_location w ON l.location = w.id
            LEFT JOIN product p ON l.product=p.id
            ${combo_join}
            ${category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$3`: ''}
            LEFT JOIN wh_storer s ON s.id = l.owner
            WHERE ${_where.text}
            ORDER BY l.product, l.expired_date
            OFFSET ${offset} LIMIT ${limit}`;
        }else{
            sql = `SELECT 
            l.id, l.batch_id, l.product, p.name, p.code, l.qty_instock, l.expired_date, w.code as location, w.warehouse 
        FROM wh_inventory_line l
        JOIN wh_location w ON l.location = w.id
        LEFT JOIN product p ON l.product=p.id
        ${combo_join}
        ${category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$3`: ''}
        WHERE l.status=$1 AND l.qty_instock>0 AND ${_where.text} ${product > 0 ? ' AND l.product = $2': ''}
        ORDER BY l.product, l.expired_date
        OFFSET ${offset} LIMIT ${limit}`
        }
        let rows = await this._query(sql, params);

        let count = offset + rows.length;
        if (rows.length >= limit){
            //reset params to make it correct after evaluate domains.
            params = [3];
            if (product > 0){
                params.push(product);
            }
            _where = this.db.utils.evalPrefix(_domains, params);
            let sql_count;
            if (args.by_location){
                sql_count = `WITH l AS (
                    SELECT l.owner, l.product, l.location, l.expired_date, SUM(l.qty_instock) as qty_instock 
                    FROM wh_inventory_line l 
                    WHERE l.qty_instock > 0 AND l.status=$1 ${product > 0 ? ' AND l.product = $2': ''}
                    GROUP BY l.owner, l.product, l.location, l.expired_date
                    )
                SELECT 
                    COUNT(*) as total
                FROM l
                JOIN wh_location w ON l.location = w.id
                LEFT JOIN product p ON l.product=p.id
                ${combo_join}
                ${category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$3` : ''}
                WHERE ${_where.text}
                `
            }else{
                sql_count = `SELECT COUNT(*) as total FROM wh_inventory_line l
            JOIN wh_location w ON l.location = w.id
            LEFT JOIN product p ON l.product=p.id
            ${combo_join}
            ${category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$3` : ''}
            WHERE l.status=$1 AND l.qty_instock>0 AND ${_where.text} ${product > 0 ? ' AND l.product = $2': ''}`
            }
            let rscount = await this._query(sql_count, params);
            count = parseInt(rscount[0].total);
        }
        let cursor = null;
        let warehouses = [];
        if (!warehouse){
            const Warehouse = this.db.getModel('wh.warehouse');
            let ids = rows.map(r => r.warehouse);//remove dupplicate
            warehouses = await Warehouse.search([['id', 'IN', Array.from(new Set(ids))]]);
        }
        for(let row of rows){
            let wh = warehouses.find(w => w.id == row.warehouse);
            if (wh){
                row.location = `${wh.name} - ${row.location}`;
            }
            if (cursor == null){
                cursor = row;
                row.first = true;
                row.total = 1;
            }else{
                if (cursor.product == row.product){
                    cursor.total++;
                }else{
                    cursor = row;
                    row.first = true;
                    row.total = 1;
                }
            }
        }
        return {
            items: rows,
            meta: {
                total: count,
                perpage: limit,
                page,
                pages: Math.ceil(count/limit)
            }
        };
    }

    async combo_by_batch(args, opts){
        const {
            warehouse, 
            product, 
            location, 
            storer, 
            category,
            combo,
        } = args;
        let limit = opts.perpage || 20;
        let page = opts.page || 1;
        let offset = (page - 1) * limit;

        let sql = ''
        let params = [3];
        let _domains = [];
        if (location){
            _domains.push(['w.code', 'STARTS', location])
        }
        if (storer){
            _domains.push(['l.owner', '=', storer]);
        }
        if (warehouse){
            _domains.push(['w.warehouse', '=', warehouse]);
        }

        let JOINS = [
            'JOIN wh_location w ON l.location = w.id',
        ];
        let SELECT = [
            'bl.id AS batch_id',
            'p.id AS product',
            'p.name',
            'p.code',
            'SUM(l.qty_instock) as qty_instock',
            'bl.expired_date'
        ]
        let GROUP_BY = ['bl.id', 'p.id'];
        if (combo == 1){
            //loc san pham combo
            _domains.push(['p.is_combo', '=', true])
            JOINS.push('JOIN product p ON l.product=p.id');
            JOINS.push('LEFT JOIN wh_inventory_line bl ON l.batch_id = bl.id');
        }else if (combo == 2){
            //loc san pham la thanh phan cua combo
            JOINS.push('JOIN product p ON l.product=p.id');
            JOINS.push('LEFT JOIN vw_product_combo_item pc ON p.id = pc.item');
            JOINS.push('LEFT JOIN wh_inventory_line bl ON l.batch_id = bl.id');
            _domains.push(['pc.item', '<>', null])
        }else if (combo == 3){
            JOINS.push('JOIN product co ON l.product=co.id');
            JOINS.push('LEFT JOIN combo_inventory_line cil on l.org_line_id = cil.inv_line OR l.batch_id = cil.inv_line');
            JOINS.push('LEFT JOIN wh_inventory_line bl ON cil.source_batch = bl.id');
            JOINS.push('LEFT JOIN product_combo pc on l.product = pc.product and cil.id is null');
            JOINS.push('LEFT JOIN product p ON bl.product = p.id OR pc.item = p.id')
            _domains.push(['co.is_combo', '=', true]);
            SELECT = [
                'bl.id as batch_id',
                'co.id as combo',
                'co.name as combo_name',
                'p.id as product',
                'p.name as name',
                'p.code as code',
                'SUM(l.qty_instock * COALESCE(cil.quantity, pc.quantity)) as qty_instock',
                'bl.expired_date'
            ]
            GROUP_BY = ['bl.id', 'co.id', 'p.id'];
        }else if (combo == 4){
            JOINS.push('JOIN product co ON l.product=co.id');
            JOINS.push('LEFT JOIN combo_inventory_line cil on l.org_line_id = cil.inv_line OR l.batch_id = cil.inv_line');
            JOINS.push('LEFT JOIN wh_inventory_line bl ON (co.is_combo = TRUE AND cil.source_batch = bl.id) OR ((co.is_combo IS NULL OR co.is_combo = FALSE) AND l.batch_id = bl.id)');
            JOINS.push('LEFT JOIN product_combo pc on l.product = pc.product and cil.id is null');
            JOINS.push('LEFT JOIN product p ON bl.product = p.id OR pc.item = p.id')
            SELECT = [
                'bl.id AS batch_id',
                '0 as combo',
                'p.id AS product',
                'p.name AS name',
                'p.code AS code',
                `SUM(
                CASE 
                    WHEN cil.quantity > 0 THEN cil.quantity * l.qty_instock
                    WHEN pc.quantity > 0 THEN pc.quantity * l.qty_instock
                    ELSE l.qty_instock
                    END
                ) as qty_instock`,
                'bl.expired_date'
            ]
            GROUP_BY = ['bl.id', 'p.id'];
        }

        if (product > 0){
            _domains.push(['p.id', '=', product])
        }
        if (category > 0){
            JOINS.push('LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$2');
            _domains.push('|');
            _domains.push(['p.category_id', '=', category]);
            _domains.push(['c.ancestor_id', '=', category]);
        }

        let _where = this.db.utils.evalPrefix(_domains, params);
            sql = `SELECT ${SELECT.join(',')}
FROM wh_inventory_line l
${JOINS.join('\n')}
WHERE l.status=$1 AND l.qty_instock>0 AND ${_where.text}
GROUP BY ${GROUP_BY.join(',')}
ORDER BY product, expired_date
OFFSET ${offset} LIMIT ${limit}`;
        let rows = await this._query(sql, params);
        let count = offset + rows.length;
        if (rows.length >= limit){
            //reset params to make it correct after evaluate domains.
            params = [3];
            _where = this.db.utils.evalPrefix(_domains, params);
            let sql_count = `SELECT COUNT(*) OVER() as total FROM wh_inventory_line l
            ${JOINS.join('\n')}
            WHERE l.status=$1 AND l.qty_instock>0 AND ${_where.text}
            GROUP BY ${GROUP_BY.join(',')}
            LIMIT 1`
            let rscount = await this._query(sql_count, params);
            count = parseInt(rscount[0].total);
        }
        let cursor = null;
        for(let row of rows){
            if (cursor == null){
                cursor = row;
                row.first = true;
                row.total = 1;
            }else{
                if (cursor.product == row.product && cursor.combo == row.combo){
                    cursor.total++;
                }else{
                    cursor = row;
                    row.first = true;
                    row.total = 1;
                }
            }
        }
        return {
            items: rows,
            meta: {
                total: count,
                perpage: limit,
                page,
                pages: Math.ceil(count/limit)
            }
        };
    }

    async combo(args, opts){
        const {
            warehouse, 
            product, 
            location, 
            storer, 
            category,
            combo,
        } = args;
        let limit = opts.perpage || 20;
        let page = opts.page || 1;
        let offset = (page - 1) * limit;

        let sql = ''
        let params = [3];
        let _domains = [];
        if (location){
            _domains.push(['w.code', 'STARTS', location])
        }
        if (storer){
            _domains.push(['l.owner', '=', storer]);
        }
        if (warehouse){
            _domains.push(['w.warehouse', '=', warehouse]);
        }

        let JOINS = [
            'JOIN wh_location w ON l.location = w.id',
        ];
        let SELECT = [
            'p.id AS product',
            'p.name',
            'p.code',
            'SUM(l.qty_instock) as qty_instock',
        ]
        let GROUP_BY = ['p.id'];
        if (combo == 1){
            //loc san pham combo
            _domains.push(['p.is_combo', '=', true]);
            JOINS.push('JOIN product p ON l.product=p.id');
            JOINS.push('LEFT JOIN wh_inventory_line bl ON l.batch_id = bl.id');
        }else if (combo == 2){
            //loc san pham la thanh phan cua combo
            JOINS.push('JOIN product p ON l.product=p.id');
            JOINS.push('LEFT JOIN vw_product_combo_item pc ON p.id = pc.item');
            JOINS.push('LEFT JOIN wh_inventory_line bl ON l.batch_id = bl.id');
            _domains.push(['pc.item', '<>', null])
        }else if (combo == 3){
            JOINS.push('JOIN product co ON l.product=co.id');
            JOINS.push('LEFT JOIN combo_inventory_line cil on l.org_line_id = cil.inv_line OR l.batch_id = cil.inv_line');
            JOINS.push('LEFT JOIN wh_inventory_line bl ON cil.source_batch = bl.id');
            JOINS.push('LEFT JOIN product_combo pc on l.product = pc.product and cil.id is null');
            JOINS.push('LEFT JOIN product p ON bl.product = p.id OR pc.item = p.id')
            _domains.push(['co.is_combo', '=', true]);
            SELECT = [
                'p.id as product',
                'p.name as name',
                'p.code as code',
                'SUM(l.qty_instock * COALESCE(cil.quantity, pc.quantity)) as qty_instock',
            ]
            GROUP_BY = ['p.id'];
        }else if (combo == 4){
            JOINS.push('JOIN product co ON l.product=co.id');
            //Map theo org_line_id nhung neu dieu chuyen thi bay gio no se la so lo.
            JOINS.push('LEFT JOIN combo_inventory_line cil on l.org_line_id = cil.inv_line OR l.batch_id = cil.inv_line');
            JOINS.push('LEFT JOIN wh_inventory_line bl ON (co.is_combo = TRUE AND cil.source_batch = bl.id) OR ((co.is_combo IS NULL OR co.is_combo = FALSE) AND l.batch_id = bl.id)');
            JOINS.push('LEFT JOIN product_combo pc on l.product = pc.product and cil.id is null');
            JOINS.push('LEFT JOIN product p ON bl.product = p.id OR pc.item = p.id')
            SELECT = [
                'p.id AS product',
                'p.name AS name',
                'p.code AS code',
                `SUM(
                CASE 
                    WHEN cil.quantity > 0 THEN cil.quantity * l.qty_instock
                    WHEN pc.quantity > 0 THEN pc.quantity * l.qty_instock
                    ELSE l.qty_instock
                    END
                ) as qty_instock`,
            ]
            GROUP_BY = ['p.id'];
        }
        if (product > 0){
            _domains.push(['p.id', '=', product])
        }
        if (category > 0){
            JOINS.push('LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=$2');
            _domains.push('|');
            _domains.push(['p.category_id', '=', category]);
            _domains.push(['c.ancestor_id', '=', category]);
        }

        let _where = this.db.utils.evalPrefix(_domains, params);
            sql = `SELECT ${SELECT.join(',')}
FROM wh_inventory_line l
${JOINS.join('\n')}
WHERE l.status=$1 AND l.qty_instock>0 AND ${_where.text}
GROUP BY ${GROUP_BY.join(',')}
ORDER BY product
OFFSET ${offset} LIMIT ${limit}`;
        let rows = await this._query(sql, params);
        let count = offset + rows.length;
        if (rows.length >= limit){
            //reset params to make it correct after evaluate domains.
            params = [3];
            if (product > 0){
                params.push(product);
            }
            _where = this.db.utils.evalPrefix(_domains, params);
            let sql_count = `SELECT COUNT(*) OVER() as total FROM wh_inventory_line l
            ${JOINS.join('\n')}
            WHERE l.status=$1 AND l.qty_instock>0 AND ${_where.text}
            GROUP BY ${GROUP_BY.join(',')}
            LIMIT 1`
            let rscount = await this._query(sql_count, params);
            count = parseInt(rscount[0].total);
        }
        return {
            items: rows,
            meta: {
                total: count,
                perpage: limit,
                page,
                pages: Math.ceil(count/limit)
            }
        };
    }

    async stock_card(args){
        let {warehouse, 
            owner,
            start, end, product} = args;
        if (!warehouse || !start || !end || !product){
            return {
                items: [], meta: {total: 0}
            }
        }
        let pre_sql = `SELECT SUM(quantity) as quantity FROM vw_inventory_instock v JOIN wh_location l ON v.location = l.id
        WHERE l.warehouse=$1 AND v.effective_date<$2 AND status != 9 AND v.product=$3`;
        let pre_val = [warehouse, start, product];
        let bet_val = [warehouse, start, end, product];
        let owner_where = '';
        if (Array.isArray(owner) && owner.length > 0){
            pre_val.push(owner.map(o => o.id));
            bet_val.push(owner.map(o => o.id));
            pre_sql += ` AND v.owner IN ($${pre_val.length})`
            owner_where = ' AND i.owner IN ($5)'
        }else if (owner > 0){
            pre_val.push(owner);
            bet_val.push(owner);
            pre_sql += ` AND v.owner=$${pre_val.length}`;
            owner_where = 'AND i.owner=$5';
        }
        let pre = await this._query(pre_sql, pre_val);
        
        let bet_sql = `SELECT 
        i.id, i.inventory, t.code, t.reference, i.product, i.qty_approved as quantity, i.receive_date as effective_date,
        i.expired_date,
        0 as source_id
        ${args.party ? ', s.name AS party': ''}
        , t.type
        FROM wh_inventory_line i 
        JOIN wh_inventory t ON i.inventory = t.id
        JOIN wh_location l ON i.location = l.id
        ${args.party ? 'LEFT JOIN product_supplier s ON t.supplier=s.id' : ''}
        WHERE l.warehouse=$1 AND i.receive_date >= $2 AND i.receive_date <= $3 AND i.status=3 AND i.product=$4 ${owner_where}
        UNION
        SELECT i.id, i.inventory, t.code, t.reference, i.product, -lo.quantity as quantity, i.ship_date as effective_date,
        ls.expired_date,
        ls.id as source_id
        ${args.party ? ', c.name AS party': ''}
        , t.type
        FROM wh_inventory_line i 
        JOIN wh_inventory t ON i.inventory = t.id
        JOIN wh_location l ON i.loc_from = l.id
        ${args.party ? `LEFT JOIN wh_inventory_buyer b ON t.id=b.id
        LEFT JOIN wh_customer c ON b.customer=c.id` : ''}
        LEFT JOIN wh_inventory_line_out lo ON i.id = lo.line
        LEFT JOIN wh_inventory_line ls ON lo.line_source = ls.id
        WHERE l.warehouse=$1 AND i.ship_date >= $2 AND i.ship_date <= $3 AND i.product=$4 AND lo.quantity IS NOT NULL AND (i.status=3 OR i.status=2) ${owner > 0 ? 'AND i.owner=$5': ''}`;
        
        const Product = this.db.getModel('product');
        const Inv = this.db.getModel('wh.inventory');

        const product_ = await Product.findById(product);

        let bet = await this._query(bet_sql, bet_val);
        let result = [{
            inv: 'Tồn đầu', reference: '', inbound: '', outbound: '', after: pre[0].quantity,
            list_price: product_.list_price,
        }];
        const _ = require("underscore");
        bet = _.sortBy(bet, 'effective_date');
        let current = pre[0].quantity;
        const TYPES = {};
        for(let t of Inv.fields.type.options){
            TYPES[t.id] = t.text;
        }
        for(let r of bet){
            current += r.quantity;
            result.push({
                list_price: product_.list_price,
                inv: r.code, 
                inv_id: r.inventory,
                reference: r.reference,
                inbound: r.quantity > 0 ? r.quantity: 0,
                outbound: r.quantity > 0 ? 0 : r.quantity * -1,
                date: r.effective_date,
                expiry: r.expired_date,
                party: r.party,
                after: current,
                type: TYPES[r.type],
            });
        }
        return {
            items: result,
            meta: {
                total: result.length
            }
        };
    }

    /**
     * Bao cao xuat nhap ton theo kho
     */
    async xnt(args){
        let {warehouse, start, end, owner, category, combo} = args;
        if (!warehouse || !start || !end){
            return {
                items: [], meta: {total: 0}
            }
        }

        let pre = await this.instock_to_date(args);
        let bet = await this.inventory_between(args);
        let pending = await this.count_pending(args);

        let result = {};
        for(let line of pre){
            result[line.product] = { 
                product: line.product, 
                before: line.quantity, 
                before_value: line.price * line.quantity,
                list_price: line.price,
                pending: 0,
                inbound: 0, outbound: 0, 
                outbound_promotion: 0,
                after: line.quantity};
        }
        for(let line of bet){
            if (!result[line.product]){
                result[line.product] = {
                    product: line.product, before: 0, 
                    before_value: 0,
                    pending: 0,
                    inbound: 0, outbound: 0, 
                    outbound_promotion: 0,
                    after: 0}
            }
            let r = result[line.product];
            r.list_price = line.list_price;
            if (line.quantity > 0){
                r.inbound += line.quantity;
            }else{
                r.outbound += line.quantity * -1;
                if (line.issue_code == 1){
                    r.outbound_promotion += line.quantity * -1;
                }
            }
            r.after = r.before + r.inbound - r.outbound;
            //count product in wait
        }
        for(let line of pending){
            if (result[line.product]){
                result[line.product].pending = line.quantity;
            }
        }
        let items = Object.values(result);
        return {
            items,
            meta: {
                total: items.length
            }
        } 
    }

    /**
     * Để kiểm kê
     * @param {*} args 
     * @param {*} opts 
     * @returns 
     */
    async inv_check(args, opts){
        const {warehouse, product, location, storer, category} = args;
        let sql = ''
        let params = [];
        let _domains = [
            ['l.qty_instock', '>', 0],
            ['l.status', '=', 3]
        ];
        if (product > 0){
            _domains.push(['l.product', '=', product]);
        }
        if (location){
            _domains.push(['w.code', 'STARTS', location])
        }
        if (storer){
            _domains.push(['l.owner', '=', storer]);
        }
        if (warehouse){
            _domains.push(['w.warehouse', '=', warehouse]);
        }
        if (category > 0){
            _domains.push('|');
            _domains.push(['p.category_id', '=', category]);
            _domains.push(['c.ancestor_id', '=', category]);
            if (isNaN(category)){
                throw new Error("Invalid category");
            }
        }
        let _where = this.db.utils.evalPrefix(_domains, params);
        sql = `
        WITH table1 AS (
            SELECT 
                p.id as product, p.name, p.code, p.barcode, 
                SUM(l.qty_instock) as qty_instock 
            FROM wh_inventory_line l 
            LEFT JOIN product p ON l.product=p.id
            JOIN wh_location w ON l.location = w.id
            ${category > 0 ? `LEFT JOIN product_category_tree c ON p.category_id = c.category_id AND c.ancestor_id=${category}`: ''}
            WHERE ${_where.text}
            GROUP BY p.id)
        SELECT 
            distinct on (table1.product)
            table1.*, u.display_name as unit_name, u.id as unit_id
        FROM table1
        LEFT JOIN product_units pu ON table1.product = pu.product
        LEFT JOIN res_unit u ON pu.unit = u.id AND u.factor = 1
        ORDER BY table1.product, u.id
        `;

        let rows = await this._query(sql, params);
        let count = rows.length;
        return {
            items: rows,
            meta: {
                total: count,
            }
        };
    }

    async get_fields(opts){
        let fields = super.get_fields(opts);
        if (opts && opts.to_print === true) {
            fields.push({
                name: 'warehouse',
                fullname: 'warehouse',
                label: 'Kho',
            });
            fields.push({
                name: 'items',
                fullname: 'items',
                label: 'Dòng',
            });
            let items = [{name: 'items.product', fullname: 'items.product', label: 'Sản phẩm'},
            {name: 'items.name', fullname: 'items.name', label: 'Tên Sản phẩm'},
            {name: 'items.code', fullname: 'items.code', label: 'Mã Sản phẩm'},
            {name: 'items.qty_instock', fullname: 'items.qty_instock', label: 'Tồn kho'},
            {name: 'items.expired_date', fullname: 'items.expired_date', label: 'Ngày hết hạn'},
            {name: 'items.location', fullname: 'items.location', label: 'Vị trí'},
            {name: 'items.unit', fullname: 'items.unit', label: 'Đơn vị'},
            {name: 'items.list_price', fullname: 'items.list_price', label: 'Giá niêm yết'},
            {name: 'items.pending', fullname: 'items.pending', label: 'Hàng đang chờ xuất kho'},
        ]
            fields = fields.concat(items);
        }
        return fields;
    }
}

//Expose demo generator để route public dùng lại (không cần khởi tạo model, không cần DB).
module.exports = WhReport;
module.exports.demoInstockDashboard = function(){
    return WhReport.prototype._demo_instock_dashboard.call({});
};