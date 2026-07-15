const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const { SALE_PRICE_UPDATE_PRICE, SALE_PRICE_OPT_EXCLUSIVE } = require('./const');
const required = true;

class SalePrice extends Model {
    constructor(db) {
        super("sale_price", {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên', unique: true },
            effective_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Ngày bắt đầu' },
            expires_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Ngày hết hạn' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: true, label: 'Áp dụng' },
            vat_included: {datatype: DATATYPES.BOOLEAN, required, default: false, label: 'Giá đã có VAT'},
            vat_default: {datatype: DATATYPES.PERCENT, required, default: 0, label: 'VAT'},
            opt_exclusive: { datatype: DATATYPES.SMALLINT, required, label: 'SP Ngoài', default: 0 },
            opt_change_price: { datatype: DATATYPES.SMALLINT, required, label: 'Cho phép sửa giá', default: 0 },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            for_owner: auth.VIEW_ORDER.id,
            products: auth.VIEW_ORDER.id,
            write: auth.PRICE.id,
            delete: auth.MANAGE.id,
        }
    }

    opt_exclusive(id) {
        if (id) {
            return SALE_PRICE_OPT_EXCLUSIVE[id];
        }
        return Object.values(SALE_PRICE_OPT_EXCLUSIVE._properties);
    }
    opt_change_price(id){
        if (id){
            return SALE_PRICE_UPDATE_PRICE[id];
        }
        return Object.values(SALE_PRICE_UPDATE_PRICE._properties);
    }

    async search(domains, opts={}){
        if (!this._user_can(auth.ALL_STORER)){
            const SU = this.db.getModel('wh.storer.user');
            let my_storers = await SU.search([['party', '=', this.user.party_id]]);
            if (!Array.isArray(opts.joins)){
                opts.joins = [];
            }
            opts.joins.push({to: 'sale.price.storer', as: '_t1', by: 'id', column: 'sale_price'});
            //do đặc sale_price storer là quan hệ 1-nhiều, nên sẽ bị lặp nếu
            //bảng giá có nhiều chủ hàng mà user cũng được phân nhiều chủ hàng trong số đó.
            //đặt distinct để loại bớt.
            opts.distinct_on = "sale_price.id";
            if (Array.isArray(domains)){
                domains = [
                    '|',
                    ['_t1.storer', '=', 'NULL'],
                    ['_t1.storer', 'IN', my_storers.map(s => s.storer)]
                ].concat(domains);
            }
        }
        return this._search(domains, opts);
    }

    async beforeUpdate(args, record, opts){
        await super.beforeUpdate(args, record, opts);
        const SPS = this.db.getModel('sale.price.storer');
        let storers = await SPS.search([['sale_price', '=', record.id]]);
        if (storers.length > 0){
            const SU = this.db.getModel('wh.storer.user');
            let my_storers = await SU.search([['party', '=', this.user.party_id]]);
            my_storers = my_storers.map(s => s.storer);
            if (!storers.find(s => my_storers.includes(s.storer))){
                throw new Error('Bạn không được quyền thực hiện với chủ hàng hiện tại.');
            }
        }
    }

    async read(domains, opts) {
        let rs = await super.read(domains, opts);
        const Storer = this.db.getModel('sale.price.storer');
        for (let r of rs) {
            let storers = await Storer.search([['sale_price', '=', r.id]], { includes: ['storer'], fields: ['storer.name', 'storer.id'] })
            r.storers = storers.map(s => {
                return s.storer_id;
            });
            r.all_storer = r.storers.length == 0;
            r._storers = storers.map(s => {
                return {
                    id: s.storer_id, name: s.storer_name
                }
            }); 
        }
        return rs;
    }
    validate(data, insert){
        if (!data.vat_default){
            data.vat_default = 0;
        }
        super.validate(data, insert);
    }
    async write(data, opts) {
        const Line = this.db.getModel('sale.price.item');
        const Storer = this.db.getModel('sale.price.storer');

        if (moment(data.expires_date).isBefore(moment(data.effective_date)) || 
        moment(data.expires_date).endOf('day').isBefore(moment())){
            throw new Error('Ngày áp dụng không đúng');
        }
        if (data.all_storer){
            data.storers = null;
        }else if(!data.storers || !data.storers.length){
            throw new Error("Cần chọn ít nhất một chủ hàng");
        }

        let _client = await this.pool.connect();
        try {
            //start transaction
            await _client.query("BEGIN");
            let saleprice = await super.write(data, { _client });
            if (data.storers) {
                let db_storers = await Storer.search([['sale_price', '=', saleprice.id]]);
                for (let r of db_storers) {
                    if (!data.storers.find(re => re == r.storer)) {
                        await Storer.remove([['id', '=', r.id]], { _client });
                    }
                }
                for (let r of data.storers) {
                    if (!db_storers.find(s => s.storer == r)){
                        await Storer.write({sale_price: saleprice.id, storer: r}, { _client });
                    }
                }
            }
            await _client.query("COMMIT");
            _client.emit('committed');
            if (saleprice.meta.row_count > 0) {
                //username, action, category, info, objectid
                this.db.log(this.user.username, saleprice.meta.is_update ? 'cập nhật' : 'tạo đơn', 'sale.price', data, saleprice.id);
            }
            return saleprice;
        } catch (e) {
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }

    async products(domains, opts){
        const {sale_price, owner} = opts;
        let sp = {};
        try {
            sp = await this.findById(sale_price);
        } catch (error) {
            return [];            
        }
        for(let d of domains){
            if (Array.isArray(d) && d[0].indexOf('.') < 0){
                d[0] = 'product.' + d[0];
            }
        }
        if (opts.q){
            domains.push('|');
            domains.push(['product.code', 'ILIKE', opts.q]);
            domains.push(['product.tsv', 'tsplain', opts.q]);
        }
        let values = [sale_price];
        let _where = this.db.utils.evalPrefix(domains, values);
        let sql = `SELECT 
        product.*, p.price as price, u.display_name as unit_name, u.factor as unit_factor, u.rate as unit_rate 
        FROM
        product
        LEFT JOIN res_unit u ON product.default_uom = u.id
        LEFT JOIN sale_price_item AS p ON product.id = p.product AND p.sale_price = $1
        WHERE ${_where.text}
        ${(sp.opt_exclusive == SALE_PRICE_OPT_EXCLUSIVE.DISALLOW || opts.only_priced) ? 'AND p.sale_price IS NOT NULL' : ''}
        AND salable = true
        ORDER BY product.code`
        if (opts.limit > 0) {
            _where.values.push(opts.limit || 20);
            sql += ' LIMIT $' + _where.values.length
        }
        if (opts.offset > 0) {
            _where.values.push(opts.offset);
            sql += ' OFFSET $' + _where.values.length
        }
        let rs = await this.pool.query({
            text: sql,
            values: _where.values
        });
        let avai = {}
        if (opts.check_availability !== false){
            const Sale = this.db.getModel('sale.order');
            avai = await Sale.check_availability(0, owner, rs.rows.map(r => r.id));
        }

        return rs.rows.map(row => {
            row.display_name = `${row.code}.${row.name}`;
            row.pending = avai[row.id] ? avai[row.id].pending : 0;
            row.instock = avai[row.id] ? avai[row.id].instock : 0;
            row.vat = sp.vat_included ? 0 : row.vat || sp.vat_default;
            row._alert = sp.opt_exclusive != SALE_PRICE_OPT_EXCLUSIVE.ALLOW;
            return row;
        });
    }

    async for_owner(owner){
        owner = parseInt(owner);
        if (!owner){
            return [];
        }
        let sql = `SELECT p.* FROM sale_price p
        LEFT JOIN sale_price_storer as s ON p.id = s.sale_price 
        WHERE 
        p.active = true AND p.effective_date <= $2 AND p.expires_date >= $3 AND 
        (s.storer = $1 OR s.storer IS NULL)`
        let rs = await this.pool.query({
            text: sql, values: [owner, moment().endOf('day').toDate(), moment().startOf('day').toDate()]
        });
        return rs.rows;
    }

    async is_available(id, owner){
        let sp = await this.first([['id', '=', id]]);
        if (!sp){
            return false;
        }
        if (sp.storer && storer != owner) {
            return false;
        }
        let now = moment().startOf('day');
        if (moment(sp.effective_date).isAfter(now) || moment(sp.expires_date).isBefore(now)){
            return false;
        }
        return true;
    }
}

module.exports = SalePrice;