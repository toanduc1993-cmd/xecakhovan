const core = require('template-core');
const { DATATYPES, Model } = core.models;
const numeral = require('numeral');
const auth = require('../auth');
const required = true;
class WhBarcode extends Model {
    constructor(db) {
        super("wh_barcode", {
            id: { pk: true, datatype: "bigserial", label: 'ID' },
            line: { datatype: DATATYPES.INTEGER, relationship: { model: 'wh.inventory.line', ondelete: 'CASCADE' }, label: 'Dòng' },
            issued: { datatype: DATATYPES.BOOLEAN, label: 'Đã xuất', default: false },
        }, db);
    }

    permissions() {
        return {
            generate: auth.GEN_BARCODE.id,
            move: auth.GEN_BARCODE.id,
            read: true,
            get_code: true,
        }
    }

    async generate(lines) {
        let rs = [];
        //mode = create
        //recycle mode is not implemented.
        for (let line of lines) {
            //check current code
            let curr = await this.count([['line', '=', line.id]]);
            let to_create = line.quantity - curr;
            let tasks = [];
            for (let i = 0; i < to_create; i++) {
                tasks.push(this.write({ line: line.id, issued: false }));
            }
            let line_rs = await Promise.all(tasks);
            rs.push(line_rs);
        }
        return rs;
    }

    async move(codes) {
        let rs = [];
        for (let code of codes) {
            let r = await this.write({ id: code.id, line: code.line, issued: false });
            rs.push(r);
        }
        return rs;
    }

    async search(domains, opts){
        let rs = await super.search(domains, opts);
        for(let r of rs){
            r.barcode = numeral(r.id).format('0000000');
        }
        return rs;
    }

    async read(domains, opts) {
        if (!opts) opts = {};
        opts.joins = [
            { to: 'wh.inventory.line', by: 'line', as: 'line' },
            { to: 'product', by: 'line.product', as: 'product' },
        ]
        return super.read(domains, opts);
    }

    get_code(code) {
        return this.search([['id', '=', code]], {
            joins: [
                { to: 'wh.inventory.line', by: 'line', as: 'line' },
                { to: 'product', by: 'line.product', as: 'product' },
            ],
            fields: [
                'wh_barcode.id', 'line.id', 'product.id', 'product.name',
                'product.code',
                'product.list_price',
                'line.location',
                'line.unit'],
        });
    }
    async write(args, opts){
        return this._write(args, opts);
    }
}

module.exports = WhBarcode;