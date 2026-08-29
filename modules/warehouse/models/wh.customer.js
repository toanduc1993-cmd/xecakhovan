const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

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
            tax_code: {datatype: DATATYPES.SHORT_STRING, label: 'Mã số thuế'},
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
        }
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
     * Import Excel (màn /admin/warehouse/import) đi qua base _import → _write, KHÔNG qua write()
     * nên trước đây dòng thiếu "code" fail "Trường Mã là bắt buộc". Override: dòng TẠO MỚI
     * (không id) mà file không có code (hoặc code rỗng) → tự sinh mã như write(); có code →
     * giữ nguyên mã trong file. Dòng update (có id) không đụng mã.
     */
    async _import(args, opts){
        args = args || {};
        if (!args.id && (!args.code || String(args.code).trim() === '')){
            await this._generate_code(args);
        }
        return super._import(args, opts);
    }

    async write(args, options){
        if (args.address == 0){
            args.address = null;
        }
        //Vì chưa thể đặt index nên phải check như này.
        //Khi dữ liệu đã sạch rồi thì có thể đặt index và bỏ đoạn này đi.
        if (args.tax_code){
            const exist = await this.first([['tax_code', '=', args.tax_code], ['id', '<>', args.id]]);
            if (exist){
                throw new Error(`Trùng mã số thuế với khách hàng: ${exist.code} ${exist.name}`);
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