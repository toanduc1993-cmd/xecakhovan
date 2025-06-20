const core = require('template-core');
const {DATATYPES, Model} = core.models;
const moment = require('moment');

const auth = require('../auth');
const required = true;

class InqSupplier extends Model {
    constructor(db){
        super("inq_supplier", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            name: {datatype: DATATYPES.STRING_LONG, required: true, label: 'Tên'},
            supplier: {datatype: DATATYPES.INTEGER, required, label: "Nhà cung cấp", relationship: {model: 'product.supplier', ondelete: 'CASCADE'}, unique: true},
            approved: {datatype: DATATYPES.BOOLEAN, required, label: "Trạng thái", default: false},
            approved_by: {datatype: DATATYPES.STRING, label: "Người duyệt"},
            approved_date: {datatype: DATATYPES.TIMESTAMPTZ, label: "Ngày duyệt"},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW,
            write: auth.SUPPLIER,
            approve: auth.SUPPLIER,
        }
    }
    async approve(id){
        const sup = await this.findById(id);
        if (sup.approved){
            return sup;
        }
        const Supplier = this.db.getModel('product.supplier');
        await Supplier._write({
            id: sup.supplier,
            name: sup.name
        });
        return this._write({
            id: sup.id,
            approved: true,
            approved_by: this.user.username,
            approved_date: new Date(),
        });
    }
    async read(domains, opts){
        let items = await this.search(domains, opts);
        const Supplier = this.db.getModel('product.supplier');
        for(let item of items){
            let supplier = await Supplier.findById(item.supplier);
            item = Object.assign(item, supplier, {id: item.id, name: item.name});
        }
        return items;
    }
    async write(args, opts={}){
        let supplier_data = Object.assign({}, args);
        delete supplier_data.updated_at;
        delete supplier_data.approved;
        delete supplier_data.approved_by;
        delete supplier_data.approved_date;
        delete supplier_data.supplier;
        if (args.name){
            supplier_data.name = '[INQ-Tạm] ' + args.name;
        }
        if (args.supplier){
            supplier_data.id = args.supplier;
        }
        let res;
        let _client = await this.pool.connect();
        try {
            _client.query('BEGIN');
            if (args.id){
                const sup = await this.findById(args.id);
                if (sup.approved){
                    throw new Error('Không thể cập nhật ncc chính thức');
                }
            }
            const Supplier = this.db.getModel('product.supplier');
            const s = await Supplier.write(supplier_data, {_client});
            if (!args.id){
                args.approved = false;
            }
            args.supplier = s.id;
            opts._client = _client;
            console.log("write", args);
            res = await this._write(args, opts);
            await _client.query('COMMIT');
        } catch (error) {
            await _client.query('ROLLBACK');
            throw error;
        } finally {
            _client.release();
        }
        return res;
        
    }
}

module.exports = InqSupplier;