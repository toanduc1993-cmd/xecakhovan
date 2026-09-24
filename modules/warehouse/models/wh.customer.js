const {Model, DATATYPES} = require('template-core').models;
const {AccessError} = require('template-core/errors');
const auth = require('../auth');
const customer_merge = require('../lib/customer-merge');

class WhCustomer extends Model {
    constructor(db){
        super("wh_customer", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: DATATYPES.TEXT, required: true, label: 'Tên'},
            billing_name: {datatype: DATATYPES.TEXT, label: 'Tên Hóa Đơn'},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true, label: 'Mã'},
            email: {datatype: DATATYPES.STRING, label: 'Email'},
            contact_number: {datatype: DATATYPES.SHORT_STRING, label: 'Số ĐT liên lạc'},
            address: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address'}, label: 'Địa chỉ'},
            address_raw: {datatype: DATATYPES.STRING_LONG, label: 'Địa chỉ thô'},
            // A1 (đợt 2): nhận cả CCCD + MST chi nhánh (0123456789-001) → nới varchar(64) (migration 1791000000001).
            tax_code: {datatype: 'VARCHAR(64)', label: 'MST/CCCD'},
            notes: {datatype: DATATYPES.STRING_LONG, label: 'Ghi chú'},
            meta: {datatype: DATATYPES.JSONB, label: "Meta"},
            birthday: {datatype: DATATYPES.DATE, label: 'Ngày sinh'},
            established_at: {datatype: DATATYPES.DATE, label: 'Ngày thành lập'},
            // Pilot DMS — truy vết người tạo (K4). Nhóm thành viên quản lý ở sale_customer_group(.member);
            // toạ độ điểm bán gắn ở res.address (không để trực tiếp trên customer) — realign theo TechLead.
            created_by_saleman: {datatype: DATATYPES.INTEGER, label: 'CVKD tạo', relationship: {model: 'user'}},
            // KH ngưng giao dịch không xoá được (còn đơn/công nợ lịch sử) → tắt cờ này.
            // Hệ quả: bị ẩn khỏi dropdown chọn KH + không tạo được đơn hàng mới.
            active: {datatype: DATATYPES.BOOLEAN, default: true, label: 'Hoạt động'},
        }, db);
        this._query_search_fields = ['code', 'name', 'contact_number'];
    }

    permissions(){
        return {
            read: auth.CUST_VIEW.id,
            write: auth.CUST_WRITE.id,
            // Gộp KH trùng viết đè hàng nghìn dòng ở >20 bảng nghiệp vụ và tắt KH nguồn —
            // dùng quyền RIÊNG (CUST_MERGE), tách khỏi MANAGE/CUST_WRITE để cấp có kiểm soát.
            merge_preview: auth.CUST_MERGE.id,
            merge_execute: auth.CUST_MERGE.id,
        }
    }

    /** Chặn lớp 2 (ngoài req.required ở route /model/execute) cho mọi đường gọi vào model. */
    _required_merge(){
        if (!this._user_can(auth.CUST_MERGE)){
            throw new AccessError('Access denied!');
        }
    }

    /**
     * Xem trước kết quả gộp KH trùng — KHÔNG ghi gì vào DB.
     * @param {{from: any, to: any}[]} pairs cặp (KH nguồn → KH đích) do người dùng nhập/upload
     */
    async merge_preview(pairs){
        this._required_merge();
        if (!Array.isArray(pairs)){
            throw new Error('Danh sách cặp gộp không hợp lệ');
        }
        return customer_merge.preview(this.pool, pairs);
    }

    /**
     * Thực hiện gộp KH trùng. Mỗi cặp 1 transaction riêng, kết quả trả về theo từng cặp.
     */
    async merge_execute(pairs){
        this._required_merge();
        if (!Array.isArray(pairs)){
            throw new Error('Danh sách cặp gộp không hợp lệ');
        }
        const username = (this.user && this.user.username) || 'unknown';
        const rs = await customer_merge.merge(this.pool, pairs, {username});
        for(const item of rs.success){
            // Ghi vết theo KH ĐÍCH: tra lịch sử 1 KH là thấy nó đã nuốt những KH nào.
            await this.db.log(username, 'gộp khách hàng', 'wh.customer', {
                from: item.from, to: item.to, tables: item.tables,
            }, item.to);
        }
        return rs;
    }
    async init(){
        await super.init();
        await this.write({
            code: 'KHACH_VANG_LAI',
            name: 'Khách vãng lai',
            contact_number: '0',
        })
    }
    /** Sinh mã KH từ res.sequence 'wh.customer', lặp tới khi không trùng — dùng chung write() + _import(). */
    async _generate_code(args){
        const Sequence = await this.db.getModel('res.sequence');
        const sequence = await Sequence.findById('wh.customer');
        let exist = 0
        do{
            args.code = await Sequence.generate(sequence, args);
            exist = await this.count([['code', '=', args.code]]);
        }while(exist > 0)
    }

    /**
     * Cột địa chỉ nhận thêm trong file import. KHÔNG phải field của wh_customer nên phải bóc
     * khỏi args trước khi ghi — thay vào đó dùng để tìm/tạo res.address rồi set field address.
     */
    static ADDRESS_IMPORT_COLUMNS = [
        {field: 'address_line', label: 'Địa chỉ - số nhà/đường'},
        {field: 'address_ward', label: 'Địa chỉ - ID phường/xã'},
        {field: 'address_lat', label: 'Địa chỉ - vĩ độ'},
        {field: 'address_lng', label: 'Địa chỉ - kinh độ'},
    ];

    /**
     * Bổ sung các cột địa chỉ vào bảng cột gợi ý + file mẫu của màn import. Không khai ở đây
     * thì người nhập không biết là nhập được địa chỉ (chúng không nằm trong fields của model).
     */
    importable_fields(){
        return super.importable_fields().concat(WhCustomer.ADDRESS_IMPORT_COLUMNS);
    }

    /**
     * Gắn địa chỉ cho 1 dòng import từ address_line (số nhà/đường, text) và address_ward
     * (ID phường/xã của res.address.entity — file xuất sẵn ID, KHÔNG phải tên). Tìm res.address
     * khớp chính xác (cùng phường/xã + cùng line1), chưa có thì tạo mới, rồi set args.address.
     * Tỉnh/huyện suy ra từ cây res.address.entity nên file không cần cột riêng.
     *
     * Kèm 2 cột tuỳ chọn address_lat/address_lng → find_or_create ghi toạ độ lên chính bản
     * ghi res.address đó (tạo mới ghi cùng lúc, bản ghi có sẵn thì cập nhật nếu khác).
     *
     * Dòng bỏ trống hết các cột → không đụng tới address (dòng update giữ nguyên địa chỉ cũ).
     *
     * ID phường/xã sai → NÉM LỖI cho dòng đó hiện ở bảng lỗi của màn import. Nếu im lặng bỏ
     * địa chỉ, người nhập không hề biết mà nạp lại file lần nữa thì đẻ ra khách trùng.
     */
    async _import_address(args){
        const line1 = args.address_line == null ? '' : String(args.address_line).trim();
        const ward = args.address_ward == null ? '' : String(args.address_ward).trim();
        const lat = args.address_lat, lng = args.address_lng;
        for(const c of WhCustomer.ADDRESS_IMPORT_COLUMNS){
            delete args[c.field];
        }
        const blank = (v) => v == null || String(v).trim() === '';
        // Dòng không khai cột địa chỉ nào → thoát trước khi chạm tới model, giữ nguyên
        // hành vi cũ cho các file import không có địa chỉ.
        if (!line1 && !ward && blank(lat) && blank(lng)){
            return;
        }
        const Address = this.db.getModel('res.address');
        // Parse toạ độ TRƯỚC mọi thao tác DB: dòng khai toạ độ sai thì hỏng ngay từ đầu,
        // không kịp tạo địa chỉ hay tiêu số sequence mã KH.
        const coords = Address.parse_coords({lat, lng});
        if (!line1 && !ward){
            // Toạ độ nằm trên res_address chứ không phải trên wh_customer — không có địa chỉ
            // thì không có chỗ nào để lưu, im lặng bỏ đi là mất dữ liệu người nhập đã khai.
            throw new Error('Có toạ độ nhưng thiếu cột address_ward — toạ độ lưu trên bản ghi địa chỉ');
        }
        if (!ward){
            throw new Error(`Địa chỉ "${line1}" thiếu cột address_ward (ID phường/xã)`);
        }
        if (!/^\d+$/.test(ward)){
            throw new Error(`address_ward "${ward}" không phải ID phường/xã hợp lệ`);
        }
        const ward_id = parseInt(ward, 10);
        // Kiểm tra trước để báo lỗi rõ ràng: find_or_create() gặp ID lạ sẽ ném lỗi kỹ thuật
        // ("Cannot find res.address.entity with id N"), người nhập Excel không hiểu được.
        const Entity = this.db.getModel('res.address.entity');
        const entity = await Entity.first([['id', '=', ward_id]]);
        if (!entity){
            throw new Error(`Không có phường/xã nào mang ID ${ward_id} trong danh mục hành chính`);
        }
        // CHẶN ca hỏng diện rộng: địa chỉ KHÔNG có số nhà là bản ghi cấp xã, find_or_create
        // gộp CẢ XÃ vào chung 1 res_address — ghi toạ độ vào đó là đè toạ độ của mọi KH trong
        // xã. Đúng ca mà migration 1779000000008/009 phải đi dọn (thêm cờ coords_untrusted +
        // màn "Rà soát toạ độ"). Muốn có toạ độ thì phải khai kèm số nhà/đường.
        if (coords && !line1){
            throw new Error('Có toạ độ nhưng thiếu address_line — địa chỉ cấp xã dùng chung cho '
                + 'cả xã, ghi toạ độ vào sẽ đè toạ độ của mọi khách hàng trong xã đó');
        }
        // Ngay cả khi có số nhà, bản ghi địa chỉ vẫn DÙNG CHUNG cho mọi KH cùng (xã + số nhà)
        // — khai toạ độ ở file import là đổi toạ độ của cả nhóm đó. Chấp nhận ở phạm vi này vì
        // cùng số nhà thì cùng một chỗ, và người nhập chủ động khai cho chính địa chỉ ấy.
        const address = await Address.find_or_create(
            coords ? {ward_id, line1, lat: coords.lat, lng: coords.lng} : {ward_id, line1});
        args.address = address.id;
    }

    /**
     * Import Excel (màn /admin/warehouse/import) đi qua base _import → _write, KHÔNG qua write()
     * nên trước đây dòng thiếu "code" fail "Trường Mã là bắt buộc". Override: dòng TẠO MỚI
     * (không id) mà file không có code (hoặc code rỗng) → tự sinh mã như write(); có code →
     * giữ nguyên mã trong file. Dòng update (có id) không đụng mã.
     *
     * Kèm theo: bóc các cột address_* → tìm hoặc tạo res.address (xem _import_address).
     */
    async _import(args, opts){
        args = args || {};
        // Địa chỉ TRƯỚC khi sinh mã: dòng lỗi địa chỉ mà đã sinh mã rồi thì số sequence đó
        // mất luôn (res.sequence không hoàn lại), để lại lỗ hổng trong dãy mã KH.
        await this._import_address(args);
        if (!args.id && (!args.code || String(args.code).trim() === '')){
            await this._generate_code(args);
        }
        return super._import(args, opts);
    }

    async write(args, options){
        if (args.address == 0){
            args.address = null;
        }
        // ORM KHÔNG tự áp `default: true` của model khi INSERT → KH tạo từ màn Quản lý điểm bán / App / import
        // có active = NULL và BIẾN MẤT khỏi mọi dropdown (search dropdown lọc active = true) — vd không thêm
        // được vào tuyến. Bù mặc định tại cổng ghi: insert thiếu active → true. Update giữ nguyên giá trị gửi.
        if (!args.id && (args.active === undefined || args.active === null)){
            args.active = true;
        }
        //Vì chưa thể đặt index nên phải check như này.
        //Khi dữ liệu đã sạch rồi thì có thể đặt index và bỏ đoạn này đi.
        if (args.tax_code){
            // A1: rule cũ bỏ "-" khi lưu (0123456789001), rule mới giữ "-" (0123456789-001) → so trùng
            // cả 2 biến thể để KH cũ/mới không lọt nhau.
            const raw = String(args.tax_code);
            const variants = [...new Set([raw, raw.replace(/-/g, '')])];
            const exist = await this.first([['tax_code', 'IN', variants], ['id', '<>', args.id]]);
            if (exist){
                throw new Error(`Trùng MST/CCCD với khách hàng: ${exist.code} ${exist.name}`);
            }
        }
        if (!args.id && !args.code){
            await this._generate_code(args);
        }
        if (args.id){
            delete args.code;
        }
        let rs = await super.write(args, options);
        if (args.groups){
            //add new groups.
            const Group = this.db.getModel('sale.customer.group.member');
            let current_groups = await Group.search([['customer', '=', rs.id]]);
            for(let g of current_groups){
                if (!args.groups.find(i => i.id == g.customer_group)){
                    await Group.remove([['customer', '=', rs.id], ['customer_group', '=', g.customer_group]]);
                }
            }
            for(let g of args.groups){
                if (!current_groups.find(i => i.customer_group == g.id)){
                    await Group.write({customer: rs.id, customer_group: g.id});
                }
            }
        }

        return rs;
    }

    /**
     * Thêm điều kiện `active = true` cho danh sách chọn (dropdown) — KH đã ngưng không được
     * chào ra để chọn mới.
     *
     * Hai ngoại lệ BẮT BUỘC giữ, nếu bỏ sẽ hỏng dữ liệu cũ:
     * - Domain đã lọc theo `id`: model-search nạp lại giá trị ĐANG chọn của bản ghi cũ bằng
     *   `[['id','=',N]]` (cũng kèm dropdown:true). Lọc active ở đây làm ô KH của đơn/phiếu cũ
     *   hiện trống.
     * - Domain đã tự khai `active`: caller (màn quản trị, báo cáo) chủ động muốn xem cả KH ngưng.
     */
    static apply_active_filter(domains){
        const list = Array.isArray(domains) ? domains : [];
        const has = (name) => list.some(d => Array.isArray(d) && typeof d[0] === 'string'
            && (d[0] === name || d[0] === `wh_customer.${name}`));
        if (has('active') || has('id')){
            return list;
        }
        // concat gỡ 1 lớp → phần tử được nối vào là chính domain ['active','=',true].
        // Nối vào CUỐI là an toàn với domain tiền tố ('|', '!'): evalPrefix gom các mệnh đề
        // còn lại trên stack bằng AND.
        return list.concat([['active', '=', true]]);
    }

    async search(domains, options){
        if (options && options.dropdown === true){
            domains = WhCustomer.apply_active_filter(domains);
        }
        // Search KH có dấu tiếng Việt: người dùng thường gõ không dấu ("ha manh") nhưng name
        // trong DB có dấu ("Hà Mạnh"). ILIKE phân biệt dấu → miss. Pre-filter id qua unaccent()
        // rồi tắt options.q để base.search không add ILIKE gốc nữa.
        if (options && options.q && typeof options.q === 'string' && options.q.trim()){
            try {
                const q = `%${options.q.trim()}%`;
                const rs = await this.pool.query(
                    `SELECT id FROM wh_customer
                     WHERE unaccent(name) ILIKE unaccent($1)
                        OR unaccent(code) ILIKE unaccent($1)
                        OR contact_number ILIKE $1
                     LIMIT 1000`,
                    [q]
                );
                const ids = rs.rows.map(r => r.id);
                domains = (Array.isArray(domains) ? domains.slice() : []);
                domains.push(['id', 'IN', ids.length ? ids : [0]]);
                options = Object.assign({}, options);
                delete options.q;
            } catch (e){
                // Fallback im lặng nếu extension unaccent chưa cài — dùng ILIKE mặc định của base.
            }
        }
        let rs = await super.search(domains, options);
        for(let r of rs){
            r.display_label = '['+r.code + '] ' + r.name + ( r.contact_number ? ' / ' + r.contact_number : '');
        }
        return rs;
    }

    async read(domains, options){
        let rs = await this.search(domains, options);
        const Group = this.db.getModel('sale.customer.group.member');
        for(let r of rs){
            let groups = await Group.read([['customer', '=', r.id]]);
            r.groups = groups.map(g => {return {id: g.customer_group}});
        }
        return rs;
    }

}

module.exports = WhCustomer;