const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
const moment = require('moment');
const { round } = require('template-core/lib/utils');

const DETAIL_GROUPS = ['category', 'customer_group', 'product'];

class BtnetTarget extends Model {
    constructor(db){
        super("bt_target", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            name: {datatype: DATATYPES.STRING_LONG, required, label: "Tên"},
            from_date: {datatype: DATATYPES.TIMESTAMPTZ, required, label: "Từ ngày"},
            to_date: {datatype: DATATYPES.TIMESTAMPTZ, required, label: "Đến ngày"},
            amount: {datatype: DATATYPES.BIGINT, required, label: "Giá trị"},
            report_id: {datatype: DATATYPES.INTEGER, label: "ID dữ liệu"},
            meta: {datatype: DATATYPES.JSONB, label: "Meta"},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        }
    }

    async write(args, opts){
        if (args.from_date && args.to_date){
            if (moment(args.to_date).isBefore(moment(args.from_date))){
                throw new Error('Invalid date');
            }
            args.to_date = moment(args.to_date).endOf('date').toDate();
        }
        let t = await this._write(args, opts);
        if (args.detail){
            
            const Detail = this.db.getModel('bt.target.detail');
            const current = await Detail.search([['target', '=', t.id]]);
            for(let g of DETAIL_GROUPS){
                let total = 0;
                if (args.detail[g].length == 0){
                    continue;
                }
                for(let item of args.detail[g]){
                    total += item.percentage;
                }
                if (round(total, 4) != 100){
                    throw new Error("Tổng chi tiết phải là 100%");
                }
                //Xoas
                for(let item of current.filter(c => c.detail_group == g)){
                    if (!args.detail[g].find(i => i.id == item.id)){
                        await Detail.remove([['id', '=', item.id]]);
                    }
                }
                //Update
                for(let item of args.detail[g]){
                    item.target = t.id;
                    item.detail_group = g;
                    await Detail.write(item);
                }
            }
        }
        return t;
    }

    async read(domains, opts){
        let records = await this.search(domains, opts);
        for(let r of records){
            const Detail = this.db.getModel('bt.target.detail');
            const detail = await Detail.search([['target', '=', r.id]], {
                includes: ['product_category', 'customer_group', 'product'],
                fields: ['*', 'product_category.level1', 'customer_group.name', 'product.name', 'product.code']
            });
            r.detail = {};
            for(let g of DETAIL_GROUPS){
                r.detail[g] = [];
            }
            for(let d of detail){
                r.detail[d.detail_group].push(d);
            }
        }
        return records;
    }
}

module.exports = BtnetTarget;