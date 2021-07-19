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
            read: auth.REPORT_XNT.id
        }
    }

    /**
     * Ton kho tinh den thoi diem
     */
    async instock_to_date(warehouse, date, owner){
        //status = 9: Proposal
        let query = {
            text: `SELECT v.product, SUM(quantity) as quantity 
            FROM vw_inventory_instock v JOIN wh_location l ON v.location = l.id
            WHERE l.warehouse=$1 AND v.effective_date<$2 AND status != 9
            GROUP BY v.product`,
            values: [warehouse, date]
        }
        if (owner > 0){
            query = {
                text: `SELECT v.product, SUM(quantity) as quantity 
                FROM vw_inventory_instock v JOIN wh_location l ON v.location = l.id
                WHERE l.warehouse=$1 AND v.effective_date<$2 AND v.owner=$3 AND status != 9
                GROUP BY v.product`,
                values: [warehouse, date, owner]
            }
        }
        let rs = await this.pool.query(query);
        return rs.rows;
    }

    async inventory_between(warehouse, from, to, owner){
        let query_in = {
            text: `SELECT i.id, i.product, i.qty_approved as quantity FROM wh_inventory_line i JOIN wh_location l ON i.location = l.id
            WHERE l.warehouse=$1 AND i.receive_date >= $2 AND i.receive_date <= $3 AND status=3
            UNION
            SELECT i.id, i.product, -i.qty_approved as quantity FROM wh_inventory_line i JOIN wh_location l ON i.loc_from = l.id
            WHERE l.warehouse=$1 AND i.ship_date >= $2 AND i.ship_date <= $3 AND (status=3 OR status=2)
            `,
            values: [warehouse, from, to]
        }
        if (owner > 0){
            query_in = {
                text: `SELECT i.id, i.product, i.qty_approved as quantity FROM wh_inventory_line i JOIN wh_location l ON i.location = l.id
                WHERE l.warehouse=$1 AND i.receive_date >= $2 AND i.receive_date <= $3 AND status=3 AND i.owner=$4
                UNION
                SELECT i.id, i.product, -i.qty_approved as quantity FROM wh_inventory_line i JOIN wh_location l ON i.loc_from = l.id
                WHERE l.warehouse=$1 AND i.ship_date >= $2 AND i.ship_date <= $3 AND (status=3 OR status=2) AND i.owner=$4
                `,
                values: [warehouse, from, to, owner]
            }
        }
        let rs = await this.pool.query(query_in);
        return rs.rows;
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
        let warehouse = parseInt(req.query.id);
        let wh = await Warehouse.findById(warehouse);
        
        let owner = 0;
        let own = {};

        if(!isNaN(req.query.owner)) {
            owner = parseInt(req.query.owner);
            const Storer = this.db.getModel('wh.storer', this.context);
            own = await Storer.findById(owner);
        }

        if (opts.xnt){
            let {warehouse, start, end} = req.query;
            if (!warehouse || !start || !end){
                return [{
                    items: []
                }]
            }
            start = moment.unix(start).toDate();
            end = moment.unix(end).toDate();
            let pre = await this.instock_to_date(warehouse, start, owner);
            let bet = await this.inventory_between(warehouse, start, end, owner);

            let result = {};
            for(let line of pre){
                result[line.product] = { product: line.product, before: line.quantity, inbound: 0, outbound: 0, after: line.quantity};
            }
            for(let line of bet){
                if (!result[line.product]){
                    result[line.product] = {product: line.product, before: 0, inbound: 0, outbound: 0, after: 0}
                }
                let r = result[line.product];
                if (line.quantity > 0){
                    r.inbound += line.quantity;
                }else{
                    r.outbound += line.quantity * -1;
                }
                r.after = r.before + r.inbound - r.outbound;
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
                owner_name: own ? own.name : ''
            }]
        }
        if (!warehouse){
            return [{
                items: [], warehouse: {}
            }]
        }
        let arr = [3, warehouse];
        let sql = `
        WITH l AS (
            SELECT l.owner, l.product, l.location, l.expired_date, SUM(l.qty_instock) as qty_instock 
            FROM wh_inventory_line l 
            WHERE l.qty_instock > 0 AND l.status=$1
            GROUP BY l.owner, l.product, l.location, l.expired_date
            )
        SELECT 
            l.product, p.name, p.code, qty_instock, l.expired_date, w.code as location, s.name as owner 
        FROM l
        JOIN wh_location w ON l.location = w.id
        LEFT JOIN product p ON l.product=p.id
        LEFT JOIN wh_storer s ON s.id = l.owner
        WHERE w.warehouse=$2 
        ORDER BY l.product, l.expired_date`

        if(owner > 0) {
            sql = `
            WITH l AS (
                SELECT l.owner, l.product, l.location, l.expired_date, SUM(l.qty_instock) as qty_instock 
                FROM wh_inventory_line l 
                WHERE l.qty_instock > 0 AND l.status=$1
                GROUP BY l.owner, l.product, l.location, l.expired_date
                )
            SELECT 
                l.product, p.name, p.code, qty_instock, l.expired_date, w.code as location, s.name as owner 
            FROM l
            JOIN wh_location w ON l.location = w.id
            LEFT JOIN product p ON l.product=p.id
            LEFT JOIN wh_storer s ON s.id = l.owner
            WHERE w.warehouse=$2 AND l.owner = $3
            ORDER BY l.product, l.expired_date`
            arr = [3, warehouse, owner];
        }
        
        let rows = await this._query(sql, arr);
        rows.map(r => {
            r.warehouse = wh.name;
            return r;
        })
        let cached = {};
        for(let row of rows){
            row.warehouse = wh.name;
            if (!cached[row.product]){
                cached[row.product] = await Product.get_base_unit(row.product);    
            }
            row.unit = cached[row.product];
        }
        return [{
            items: rows,
            warehouse: wh
        }];
    }
    async by_expires(args, opts){
        const {warehouse, product, location, storer} = args;
        if (!warehouse){
            // return {
            //     items: [], meta: {total: 0}
            // }
        }

        let limit = opts.perpage || 20;
        let page = opts.page || 1;
        let offset = (page - 1) * limit;

        let sql = ''
        let params = [3, offset, limit];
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
        let _where = this.db.utils.evalPrefix(_domains, params);
        if (args.by_location == true){
            sql = `
            WITH l AS (
                SELECT l.owner, l.product, l.location, l.expired_date, SUM(l.qty_instock) as qty_instock 
                FROM wh_inventory_line l 
                WHERE l.qty_instock > 0 AND l.status=$1 ${product > 0 ? ' AND l.product = $4': ''}
                GROUP BY l.owner, l.product, l.location, l.expired_date
                )
            SELECT 
                l.product, p.name, p.code, qty_instock, l.expired_date, w.code as location, w.warehouse, s.name as owner 
            FROM l
            JOIN wh_location w ON l.location = w.id
            LEFT JOIN product p ON l.product=p.id
            LEFT JOIN wh_storer s ON s.id = l.owner
            WHERE ${_where.text}
            ORDER BY l.product, l.expired_date
            OFFSET $2 LIMIT $3`;
        }else{
            sql = `SELECT 
            l.id, l.product, p.name, p.code, l.qty_instock, l.expired_date, w.code as location, w.warehouse FROM wh_inventory_line l
        JOIN wh_location w ON l.location = w.id
        LEFT JOIN product p ON l.product=p.id
        WHERE l.status=$1 AND l.qty_instock>0 AND ${_where.text} ${product > 0 ? ' AND l.product = $4': ''}
        ORDER BY l.product, l.expired_date
        OFFSET $2 LIMIT $3`
        }
        let rows = await this._query(sql, params);

        let count = offset + rows.length;
        if (rows.length >= limit){
            params = [3];
            _where = this.db.utils.evalPrefix(_domains, params);
            let sql_count;
            if (args.by_location){
                sql_count = `WITH l AS (
                    SELECT l.owner, l.product, l.location, l.expired_date, SUM(l.qty_instock) as qty_instock 
                    FROM wh_inventory_line l 
                    WHERE l.qty_instock > 0 AND l.status=$1 ${product > 0 ? ' AND l.product = $4': ''}
                    GROUP BY l.owner, l.product, l.location, l.expired_date
                    )
                SELECT 
                    COUNT(*) as total
                FROM l
                JOIN wh_location w ON l.location = w.id
                WHERE ${_where.text}
                `
            }else{
                sql_count = `SELECT COUNT(*) as total FROM wh_inventory_line l
            JOIN wh_location w ON l.location = w.id
            WHERE l.status=$1 AND l.qty_instock>0 AND ${_where.text} ${product > 0 ? ' AND l.product = $4': ''}`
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
        if (owner > 0){
            pre_val.push(owner);
            bet_val.push(owner);
            pre_sql += ` AND v.owner=$${pre_val.length}`
        }
        let pre = await this._query(pre_sql, pre_val);
        
        let bet_sql = `SELECT 
        i.id, i.inventory, t.code, t.reference, i.product, i.qty_approved as quantity, i.receive_date as effective_date 
        ${args.party ? ', s.name AS party': ''}
        FROM wh_inventory_line i 
        JOIN wh_inventory t ON i.inventory = t.id
        JOIN wh_location l ON i.location = l.id
        ${args.party ? 'LEFT JOIN product_supplier s ON t.supplier=s.id' : ''}
        WHERE l.warehouse=$1 AND i.receive_date >= $2 AND i.receive_date <= $3 AND i.status=3 AND i.product=$4 ${owner > 0 ? 'AND i.owner=$5': ''}
        UNION
        SELECT i.id, i.inventory, t.code, t.reference, i.product, -i.qty_approved as quantity, i.ship_date as effective_date
        ${args.party ? ', c.name AS party': ''}
        FROM wh_inventory_line i 
        JOIN wh_inventory t ON i.inventory = t.id
        JOIN wh_location l ON i.loc_from = l.id
        ${args.party ? `LEFT JOIN wh_inventory_buyer b ON t.id=b.id
        LEFT JOIN wh_customer c ON b.customer=c.id` : ''}
        WHERE l.warehouse=$1 AND i.ship_date >= $2 AND i.ship_date <= $3 AND i.product=$4 AND (i.status=3 OR i.status=2) ${owner > 0 ? 'AND i.owner=$5': ''}`;
        
        let bet = await this._query(bet_sql, bet_val);
        let result = [{
            inv: 'Tồn đầu', reference: '', inbound: '', outbound: '', after: pre[0].quantity
        }];
        const _ = require("underscore");
        bet = _.sortBy(bet, 'effective_date');
        let current = pre[0].quantity;
        for(let r of bet){
            current += r.quantity;
            result.push({
                inv: r.code, 
                inv_id: r.inventory,
                reference: r.reference,
                inbound: r.quantity > 0 ? r.quantity: 0,
                outbound: r.quantity > 0 ? 0 : r.quantity * -1,
                date: r.effective_date,
                party: r.party,
                after: current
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
        let {warehouse, start, end, owner} = args;
        if (!warehouse || !start || !end){
            return {
                items: [], meta: {total: 0}
            }
        }

        let pre = await this.instock_to_date(warehouse, start, owner);
        let bet = await this.inventory_between(warehouse, start, end, owner);

        let result = {};
        for(let line of pre){
            result[line.product] = { product: line.product, before: line.quantity, inbound: 0, outbound: 0, after: line.quantity};
        }
        for(let line of bet){
            if (!result[line.product]){
                result[line.product] = {product: line.product, before: 0, inbound: 0, outbound: 0, after: 0}
            }
            let r = result[line.product];
            if (line.quantity > 0){
                r.inbound += line.quantity;
            }else{
                r.outbound += line.quantity * -1;
            }
            r.after = r.before + r.inbound - r.outbound;
        }
        let items = Object.values(result);
        return {
            items,
            meta: {
                total: items.length
            }
        } 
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
        ]
            fields = fields.concat(items);
        }
        return fields;
    }
}

module.exports = WhReport;