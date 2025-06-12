const core = require('template-core');
const {DATATYPES, Model} = core.models;
const moment = require('moment');
const sanitizeHtml = require('sanitize-html');

const auth = require('../auth');
const required = true;
const {
    INQUIRY_STATUS,
    INQUIRY_LINE_STATUS,
    LINE_STATUS_METRIC,
    INQUIRY_STATUS_METRIC
} = require('./const');

function removeHtml(html){
    return sanitizeHtml(html, {allowedTags: []});
}

const FLOW = [
    {from: INQUIRY_STATUS.NEW.id, to: INQUIRY_STATUS.PROCESSING.id, perm: auth.VIEW},
    {from: INQUIRY_STATUS.NEW.id, to: INQUIRY_STATUS.QUOTED.id, perm: auth.VIEW},
    {from: INQUIRY_STATUS.NEW.id, to: INQUIRY_STATUS.COMPLETED.id, perm: auth.COMPLETE},
    {from: INQUIRY_STATUS.NEW.id, to: INQUIRY_STATUS.CANCELED.id, perm: auth.COMPLETE},
    {from: INQUIRY_STATUS.PROCESSING.id, to: INQUIRY_STATUS.QUOTED.id, perm: auth.VIEW},
    {from: INQUIRY_STATUS.PROCESSING.id, to: INQUIRY_STATUS.COMPLETED.id, perm: auth.COMPLETE},
    {from: INQUIRY_STATUS.PROCESSING.id, to: INQUIRY_STATUS.CANCELED.id, perm: auth.COMPLETE},
    {from: INQUIRY_STATUS.QUOTED.id, to: INQUIRY_STATUS.COMPLETED.id, perm: auth.COMPLETE},
]

class InqInquiry extends Model {
    constructor(db){
        super("inq_inquiry", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            code: {datatype: DATATYPES.STRING, required, label: 'Mã', unique: true},
            owner: {datatype: DATATYPES.INTEGER, required, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            customer: {datatype: DATATYPES.INTEGER, required, label: 'Khách hàng', relationship: {model: 'wh.customer'}},
            quotation_days: {datatype: DATATYPES.INTEGER, required, label: 'Thời hạn báo giá'},
            status: {datatype: DATATYPES.SHORT_STRING, required, label: "Trạng thái"},
            created_by: {datatype: DATATYPES.STRING, required, label: "Người tạo"},
            notes: {datatype: DATATYPES.TEXT, label: "Ghi chú"},
            product_count: {datatype: DATATYPES.INTEGER, required, label: 'Số lượng hàng'},
        }, db);

        this.fields.status.options = Object.values(INQUIRY_STATUS);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            micro_update: auth.MANAGE.id,
            evt_micro_update: auth.MANAGE.id,
            set_status: auth.MANAGE.id,
            read: auth.VIEW.id,
            search_product: auth.VIEW.id,
            create_quotation: auth.QUOTE.id,
        }
    }

    /**
     * Cập nhật từng phần của inq và bắn event cho các user khác
     */
    async micro_update(data){
        // let data = {
        //     type: "line:update", //line:insert, product:update, product:insert, product:delete, line:delete
        //     field: "product",
        //     value: "ABC",
        //     id: 1,
        // }
        const inq = await this.findById(data.id);
        const status = INQUIRY_STATUS[inq.status];
        if (!status || status.edit === false){
            throw new Error("Không cho phép sửa ở trạng thái hiện tại");
        }
        //vẫn cho phép thêm sp nếu chưa hoàn thành.
        if (data.field == 'approved'){

        }else{
            if (!status.edit || !status.allows.includes(data.type)){
                throw new Error('Không được phép thực thiện');
            }
        }
        const Product = this.db.getModel('inq.inquiry.line.product');
        if (data.value.line){
            const Line = this.db.getModel('inq.inquiry.line');
            const line = await Line.findById(data.value.line);
            if (line.inquiry != data.id){
                throw new Error('Invalid request data');
            }
            const ls = INQUIRY_LINE_STATUS[line.status];
            if (!ls){
                throw new Error('Invalid line status');
            }
            if (data.field == 'approved'){

            }else if (!ls.edit || !ls.allows.includes(data.type)){
                throw new Error('Không được phép thực thiện');
            }
            if (data.value.id){
                const product = await Product.findById(data.value.id);
                if (product.line != line.id){
                    throw new Error('Invalid request data');
                }
            }
        }
        //update database and return record id
        switch(data.type){
            case "line:insert": 
                data.value.inquiry = inq.id;
                data.value.owner = inq.owner;
                let rs = await this._event_line_insert(data.value); 
                data.value.id = rs.id;
                data.value.updated_at = new Date();
                data.value.edit = false;
                break;
            case "line:update":
                data.value.inquiry = inq.id;
                data.value.owner = inq.owner;
                await this._event_line_update(data.value);
                data.value.updated_at = new Date();
                if (data.field == 'status'){
                    data.value._status = INQUIRY_LINE_STATUS[data.value.status];
                }
                delete data.value.edit;
                break;
            case "line:delete":
                data.value.inquiry = inq.id;
                data.value.owner = inq.owner;
                await this._event_line_delete(data.value);
                break;
            case "product:insert":
                data.value.owner = inq.owner;
                delete data.value.id;
                let r = await Product.write(data.value);
                let p = await Product._read(r.id);
                p.edit = false;
                data.value = p;
                break;
            case "product:update":
                delete data.value.edit;
                await Product.write(data.value);
                let p1 = await Product._read(data.value.id);
                p1.edit = false;
                data.value = p1;
                break;
            case "product:delete":
                await Product.remove([['id', '=', data.value.id]]);
                break;
        }
        this.db.publish('inq.inquiry:micro_update', JSON.stringify(data));
        return data;
    }

    async _event_line_insert(data){
        const Line = this.db.getModel('inq.inquiry.line');
        delete data.id;
        return Line.write(data);
    }
    async _event_line_update(data){
        const Line = this.db.getModel('inq.inquiry.line');
        const l = await Line.findById(data.id);
        if (l.inquiry != data.inquiry){
            throw new Error("Invalid data");
        }
        const status = INQUIRY_LINE_STATUS[l.status];
        if (!status || status.edit !== true){
            throw new Error("Invalid request");
        }
        return Line._write(data);
    }
    async _event_line_delete(data){
        const Line = this.db.getModel('inq.inquiry.line');
        const l = await Line.findById(data.id);
        const status = INQUIRY_LINE_STATUS[l.status];
        if (!status || !status.allows.includes('line:delete')){
            throw new Error('Không được phép xóa');
        }
        if (l.inquiry != data.inquiry){
            throw new Error("Invalid data");
        }
        return Line.remove([['id', '=', data.id], ['status', '=', INQUIRY_LINE_STATUS.NEW.id]]);
    }

    async create_quotation(args){
        //select product and create quotation
        const Quote = this.db.getModel('sale.quotation');
        const Product = this.db.getModel('product');
        //const inquiry = await this.read([['id', '=', args.id]]);
        let products = [];
        for(let line of args.lines){
            //Thomlth Cho tạo báo giá nhiều lần.
            if (line.status != INQUIRY_LINE_STATUS.COMPLETED.id
                && line.status != INQUIRY_LINE_STATUS.QUOTED.id
            ){
                continue;
            }
            if (line.margin < 0){
                continue;
            }
            for(let product of line.products){
                //Thông tin đang lấy từ client.
                //Có thể fake chỗ này. Nhưng nó không quan trọng đến mức phải lấy từ db ra.
                if (product.selected 
                    && product.supplier > 0
                    && product.approved === true 
                    && product.purchase_price > 0){
                    product.quantity = line.quantity;
                    //lấy VAT
                    const p = await Product.findById(product.product);
                    product.vat = p.vat;
                    products.push(product);
                    line.status = INQUIRY_LINE_STATUS.QUOTED.id;
                }
            }
        }
        if (products.length < 1){
            throw new Error("Please select product");
        }
        const quote = await Quote.write({
            "customer": args.customer,
            "status": 1,
            "owner": args.owner,
            "notes": 'Create from Inquiry#' + args.id,
            "effective_days": args.quotation_days,
            "sale_price": 1, //bảng giá nào?
            "discount": null,
            "discount_rate": null,
            "shipping_fee": 0,
            "lines": products.map(l => {
                return {
                    "product": l.product,
                    "quantity": l.quantity,
                    "price": core.utils.round(l.purchase_price * (1 + l.margin / 100), 2),
                    "unit": l.unit,
                    "notes": null,
                    "vat": l.vat,
                    "discount": 0,
                    "discount_rate": 0,
                    }
                }),
            }, {
                //Cho phép tạo báo giá từ sản phẩm tạm (salable == false)
                _allow_not_salable: true,
            }
        )
        
        //Đổi trạng thái sang đã chốt giá.
        //Sẽ không thêm được sp hay sửa giá.
        // await Quote._write({
        //     id: quote.id,
        //     status: Quote.STATUS.PRICE_OK,
        // });

        const Map = this.db.getModel('inq.inquiry.quote');
        await Map.write({
            inquiry: args.id,
            quote: quote.id
        });
        const Line = this.db.getModel('inq.inquiry.line');
        for(let line of args.lines){
            if (line.status == INQUIRY_LINE_STATUS.QUOTED.id){
                await Line._write({
                    id: line.id, status: line.status
                });
            }
        }
        
        /**
         * J56: Tự động chuyển sang hoàn thành nếu tất cả đã báo giá.
         */
        const inq = await this.findById(args.id);
        let status = INQUIRY_STATUS.QUOTED.id;
        if (inq.status == INQUIRY_STATUS.PROCESSING.id){
            let not_quoted = await Line.search([['inquiry', '=', inq.id], ['status', '<>', INQUIRY_LINE_STATUS.QUOTED.id]]);
            if (not_quoted.length == 0){
                status = INQUIRY_STATUS.COMPLETED.id;
            }
        }
        await this._write({
            id: args.id,
            status,
        });
        return quote;
    }

    async set_status(id, status){
        const inq = await this.findById(id);
        let flow = FLOW.find(f => f.to == status && f.from == inq.status);
        if (!flow){
            throw new Error('Không thể chuyển trạng thái');
        }
        if (!this._user_can(flow.perm)){
            throw new Error('Bạn không được quyền thực hiện.');
        }
        return this._write({id, status});
    }
    async write(args, opts={}){
        const Line = this.db.getModel('inq.inquiry.line');
        const LineProduct = this.db.getModel('inq.inquiry.line.product');
        let current_status = INQUIRY_STATUS.NEW;
        if (!args.id){
            args.created_by = this.user ? this.user.username : 'system';
            args.status = INQUIRY_STATUS.NEW.id;
            //generate code
            const Sequence = this.db.getModel('res.sequence', this.context);
            let sequence = await Sequence.findById('inq.inquiry');
            args.code = await Sequence.generate(sequence, args);

            //Gợi ý sản phẩm.
            for(let line of args.lines){
                if (!line.products || line.products.length < 1){
                    let search_domain = [['status', '<>', INQUIRY_LINE_STATUS.NEW.id]];
                    if (line.product_mfr_code){
                        search_domain.push('|');
                        search_domain.push(['customer_product_name', '=', line.customer_product_name]);
                        search_domain.push(['product_mfr_code', '=', line.product_mfr_code]);
                    }else{
                        search_domain.push(['customer_product_name', '=', line.customer_product_name])
                    }
                    let similars = await Line._search(search_domain, {
                        limit: 2
                    });
                    if (similars && similars.length > 0){
                        let product = await LineProduct.first([
                            ['line', '=', similars[0].id],
                            ['approved', '<>', false]
                        ], {
                            order_by: ['score', 'desc'],
                        });
                        if (product){
                            line.products = [
                                {
                                    product: product.product,
                                    unit: product.unit,
                                    purchase_price: product.purchase_price,
                                    margin: product.margin,
                                    list_price: product.list_price,
                                    select_type: 'Gợi ý',
                                    supplier: product.supplier,
                                    score: 0,
                                }
                            ]
                        }
                    }
                }
            }
            //hết gợi ý.
        }else{
            delete args.created_by;
            let current = await this.findById(args.id);
            current_status = INQUIRY_STATUS[current.status] || {id: current.status};
            if (!current_status.edit){
                throw new Error('Không thể sửa ở trạng thái này');
            }
        }
        args.product_count = args.lines.length;

        /**
         * J56: Tu dong update trang thai inquiry
         */
        if (current_status.id == INQUIRY_STATUS.NEW.id){
            if (args.id && args.lines.find(l => l.status && l.status != INQUIRY_LINE_STATUS.NEW.id)){
                args.status = INQUIRY_STATUS.PROCESSING.id;
            }
        }else if (current_status.id == INQUIRY_STATUS.PROCESSING.id){
            if (!args.lines.find(l => l.status != INQUIRY_LINE_STATUS.QUOTED.id)){
                args.status = INQUIRY_STATUS.COMPLETED.id;
            }
        }

        let _client = await this.pool.connect();
        try {
            await _client.query('BEGIN');
            opts._client = _client;
            const record = await this._write(args, opts);
            
            //handle removed lines
            if (current_status.edit){
                const current_lines = await Line.search([['inquiry', '=', record.id]]);
                for(let line of current_lines){
                    if (!args.lines.find(l => l.id == line.id)){
                        await Line.remove([['id', '=', line.id], ['status', '=', INQUIRY_LINE_STATUS.NEW.id]]);
                    }
                }
            }
            for(let line of args.lines){
                if (!current_status.edit && !(line.id > 0)){
                    continue;
                }
                line.owner = args.owner;
                line.inquiry = record.id;
                await Line.write(line, {_client, inq_status: current_status.id});
            }
            await _client.query('COMMIT');
            this.db.publish('inq.inquiry:micro_update', JSON.stringify({type: 'update', id: record.id, source: args._source_id}));
            return record;
        } catch (error) {
            await _client.query('ROLLBACK');
            throw error;
        } finally {
            _client.release();
        }
        
    }

    async search(domains, opts){
        const records = await this._search(domains, opts);
        for(let record of records){
            record._status = INQUIRY_STATUS[record.status] || {text: record.status};
        }
        return records;
    }

    async read(domains, opts){
        const records = await this.search(domains, opts);
        const Line = this.db.getModel('inq.inquiry.line');
        const Quote = this.db.getModel('inq.inquiry.quote');
        for(let record of records){
            record.lines = await Line.read([['inquiry', '=', record.id]], {
                includes: ['pic'],
                fields: ['*', 'pic.name'],
                order_by: ['id', 'asc'],
            });
            record.next_status = FLOW.filter(f => f.from == record.status).map(f => INQUIRY_STATUS[f.to]);
            record.quotes = await Quote.search([['inquiry', '=', record.id]], {
                includes: ['quote'],
                fields: ['quote.id', 'quote.code']
            });
            if (opts.unnest_lines){
                let lines = [];
                //Mã sản phẩm (NSX): ${_line.product_manufacturer_code || ''}
                for(let l of record.lines){
                    if (Array.isArray(l.products) && l.products.length > 0){
                        for(let p of l.products){
                            let _line = Object.assign({}, p, l)
                            _line.attributes_full = _line.attributes_str + `\nMô tả: ${removeHtml(_line.product_description)}
    Kích thước: ${_line.product_mro_size || ''}
    Trọng lượng: ${_line.product_weight || 'N/A'} kg
    Thời gian sử dụng: ${_line.product_life_time || 'N/A'} tháng 
    Số lượng mỗi pallet: ${_line.product_item_per_pallet || ''}
    Quy cách: ${_line.product_items_per_box || ''}`
                            lines.push(_line);
                        }
                    }else{
                        lines.push(l);
                    }
                }
                record.lines = lines;
            }
        }
        return records;
    }

    async get_fields(opts={}){
        let fields = super.get_fields(opts);
        if (opts.to_print){
            fields = fields.concat([
                {name: "lines.id", label: 'ID'},
                {name: "lines.purchase_price", label: 'Giá mua'},
                {name: "lines.margin", label: 'Margin'},
                {name: "lines.select_type", label: 'Loại'},
                {name: "lines.notes", label: ''},
                {name: "lines.approved", label: 'Đạt'},
                {name: "lines.product_name", label: 'Tên sản phẩm'},
                {name: "lines.product_code", label: 'Mã sản phẩm'},
                {name: "lines.product_manufacturer_code", label: 'Mã hàng SX'},
                {name: "lines.product_list_price", label: 'Giá niêm yết'},
                {name: "lines.product_catalog_page", label: 'Catalog'},
                {name: "lines.product_origin", label: 'Xuất xứ'},
                {name: "lines.product_vat", label: 'VAT'},
                {name: "lines.product_life_time", label: 'Hạn sử dụng (tháng)'},
                {name: "lines.supplier_name", label: 'Nhà cung cấp'},
                {name: "lines.price_id_docs", label: 'Giấy tờ đi kèm'},
                {name: "lines.price_id_notes", label: 'Tình trạng hàng hóa'},
                {name: "lines.price_id_has_invoice", label: 'Có hóa đơn'},
                {name: "lines.price_id_lead_days", label: 'Ngày có hàng ở kho'},
                {name: "lines.price_id_product_link", label: 'Link sản phẩm'},
                {name: "lines.mfr_name", label: 'Hãng sx'},
                {name: "lines.unit_display_name", label: 'Đơn vị'},
                {name: "lines.product_display_name", label: 'Tên sản phẩm có mã'},
                {name: "lines.attributes_str", label: 'Thuộc tính'},
                {name: "lines.customer_product_code", label: 'Mã sản phẩm KH'},
                {name: "lines.customer_product_name", label: 'Tên sản phẩm KH'},
                {name: "lines.customer_product_mfr", label: 'Nhà sản xuất KH'},
                {name: "lines.customer_product_org", label: 'Xuất xứ KH'},
                {name: "lines.customer_product_price", label: 'Giá Toán'},
                {name: "lines.customer_product_unit", label: 'Đơn vị KH'},
                {name: "lines.quantity", label: 'Số lượng'},
                {name: "lines.specs", label: 'Thông số kt KH'},
                {name: "lines.description", label: 'Mô tả'},
                {name: "lines.pic_name", label: 'Phụ trách'},
                {name: "lines._status.text", label: 'Trạng thái' },
            ])
        }
        return fields;
    }

    /**
     * Tìm sản phẩm 
     */
    async search_product(domains, opts){
        const Product = this.db.getModel('product');
        const Price = this.db.getModel('inq.product.price');

        const opts_ = Object.assign({
            limit: 25,
            includes: ['manufacturer_id'],
            fields: ['*', 'manufacturer_id.name'],
        }, opts);

        let products = await Product.search(domains, opts_);
        let limitDate = moment().add(-3, 'months');

        let prices = await Price.search([
            ['product', 'IN', products.map(p => p.id)],
            ['created_at', '>=', limitDate.toDate()],
        ], {
            orderBy: ['product', 'price', 'asc'],
            distinct_on: 'product',
            includes: ['supplier'],
            fields: ['*', 'supplier.name'],
        });
        for(let product of products){
            let pp = prices.find(p => p.product == product.id);
            if (pp){
                product.purchase_price = pp.price;
                product.supplier = pp.supplier;
                product.supplier_name = pp.supplier_name;
            }else{
                product.purchase_price = 0;
            }
        }
        return products.map(p => {
            return {
                id: p.id,
                code: p.code,
                name: p.name,
                display_name: p.display_name,
                price: p.price,
                purchase_price: p.purchase_price,
                list_price: p.list_price,
                mfr_name: p.manufacturer_id_name,
                unit: p.default_uom,
                supplier: p.supplier,
                supplier_name: p.supplier_name,
                manufacturer_code: p.manufacturer_code,
            }
        });
    }

    async remove(domains, options){
        /**
         * Chi xoa INQ moi
         */
        let d = [
            ['status', '=', INQUIRY_STATUS.NEW.id]
        ].concat(domains);
        return super.remove(d, options);
    }

    async _import(data, opts){
        if (data.status && !INQUIRY_STATUS[data.status]){
            throw new Error('Invalid status');
        }
        if (!this._user_can('sys_manage')){
            delete data.created_by;
            if (!data.id){
                data.created_by = this.user ? this.user.username : 'nobody';
            }
        }
        return this._write(data, opts);
    }
}

module.exports = InqInquiry;