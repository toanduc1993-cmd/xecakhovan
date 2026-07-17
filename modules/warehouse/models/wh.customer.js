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
            // route: deprecated (2026-07) — tuyến giao nay khai theo địa chỉ (tp_route_area).
            // Cột DB `route` còn giữ tạm 1 sprint để rollback được, sẽ drop ở migration Contract.
            birthday: {datatype: DATATYPES.DATE, label: 'Ngày sinh'},
            established_at: {datatype: DATATYPES.DATE, label: 'Ngày thành lập'},
            // Pilot DMS — truy vết người tạo (K4). Nhóm thành viên quản lý ở sale_customer_group(.member);
            // toạ độ điểm bán gắn ở res.address (không để trực tiếp trên customer) — realign theo TechLead.
            created_by_saleman: {datatype: DATATYPES.INTEGER, label: 'CVKD tạo', relationship: {model: 'user'}},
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
            const Sequence = await this.db.getModel('res.sequence');
            let sequence = await Sequence.findById('wh.customer');
            let exist = 0
            do{
                args.code = await Sequence.generate(sequence, args);
                exist = await this.count([['code', '=', args.code]]);
            }while(exist > 0)
            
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

    async search(domains, options){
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