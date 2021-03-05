var ctrl = {};

ctrl.order = async function(req, res, next){
    try {
        let data = req.body;
        const Inventory = req.db.getModel('wh.inventory', {user: req.user});
        const ProductMap = req.db.getModel('wh.3rd_product', {user: req.user});
        const Product = req.db.getModel('product', {user: req.user});
        const Settings = req.db.getModel('res.setting', {user: req.user});
        const Warehouse = req.db.getModel('wh.warehouse', {user: req.user});
        const StorerUser = req.db.getModel('wh.storer.user', {user: req.user});
        const Customer = req.db.getModel('wh.customer');
        for(let noti of data.Notifications){
            if (noti.Action.indexOf('order.update' == 0)){
                for(let item of noti.Data){
                    if (item.Status != 3 && item.Status != 2 &&
                        item.Status != 5) {
                        //chi lay don o trang thai da xac nhan.
                        //5 - xac nhan, 3- hoan thanh, 2 - da xuat kho
                        continue;
                    }
                    //create an issue note
                    let ref = 'KV-' + item.Code;
                    let check = await Inventory.count([['reference', '=', ref]]);
                    if (check > 0) {
                        continue;
                    }
                    let lines = [];
                    for(let line of item.OrderDetails){
                        let map = await ProductMap.get_product_id('ibsdc', line.ProductCode);
                        if (!map){
                            continue;
                        }
                        let unit = await Product.get_base_unit(map.product);
                        lines.push({
                            quantity: line.Quantity,
                            price: line.Price,
                            discount: line.Discount,
                            discount_ratio: line.DiscountRatio,
                            product: map.product,
                            unit: unit.id
                        });
                    }
                    try {
                        let source = await Settings.readInt('wh.kiotviet-branch.' + item.BranchId).catch(e => {});
                        if (!source){
                            //do not take order from this branch.
                            req.core.logger.info({code: item.Code}, 'kiotviet skip. branch not found');
                            continue;
                        }
                        if (!item.OrderDelivery){
                            item.OrderDelivery = {};
                        }
                        let blh = await Warehouse.search([['type', '=', 'blackhole']]);
                        let storers = await StorerUser.search([['party', '=', req.user.party_id]]);
                        if (storers.length < 1){
                            continue;
                        }
                        //tim khach hang
                        let customer = await Customer.first([['code', '=', item.CustomerCode]]);

                        let owner = storers[0].storer;
                        let invt = {
                            source, //configuration,
                            destination: blh[0].id,
                            reference: ref,
                            planned_date: item.PurchaseDate, //day la ngay mua hang. khong phai ngay du kien xuat kho.
                            notes: item.Description,
                            operation: Inventory.operations.SHIP.id,
                            type: 20,
                            //don xuat k co supplier
                            buyer: {
                                phone: item.OrderDelivery.ContactNumber || '0',
                                shipto: (customer && customer.address) ? customer.address : 1,//nowhere
                                customer: customer ? customer.id : 1, //nobody
                                name: item.CustomerName, 
                                address: item.OrderDelivery.Address + ' ' + item.OrderDelivery.LocationName,
                            },
                            owner,
                            createdby: 'kiotviet',
                            lines
                        }
                        await Inventory.write(invt);
                    } catch (error) {
                        req.core.logger.error(error, "kiotviet error");
                        req.db.log('system', `Create order fail. ${item.Code}: ${error.message}`, 'warehouse.kiotviet.api.error', item, 0);
                    }
                }
            }
        }
        res.json({ok: true, message: "Thành công!"});
    } catch (error) {
        console.log(error);
        res.status(500).json({ok: false, message: 'Lỗi'});
    }
}
ctrl.product = async function(req, res, next){
    try {
        let data = req.body;
        const ProductMap = req.db.getModel('wh.3rd_product', {user: req.user});
        const Product = req.db.getModel('product', {user: req.user});
        const Unit = req.db.getModel('res.unit', {user: req.user});
        for(let noti of data.Notifications){
            try {
                for(let item of noti.Data){
                    let map = await ProductMap.get_product_id('ibsdc', item.Code);
                    if (map){
                        continue;
                    }
                    let our = await Product.search([['code', '=', item.Code]]);
                    if (our && our[0]){
                        await ProductMap.write({third_party: 'ibsdc', other_product_id: item.Code, product: our[0].id});
                    }else{
                        let unit = await Unit.search([['display_name', '=', item.Unit]]);
                        let units = unit.map(u => u.id);
                        our = await Product.write({
                            code: item.Code, name: item.Name, purchasable: true, salable: true,
                            list_price: item.BasePrice, 
                            default_uom: units[0],
                            description: item.Description,
                            units
                        });
                        await this.write({third_party: 'ibsdc', other_product_id: item.Code, product: our.id});
                        req.db.log('system', 'Create product follow Kiotviet', 'warehouse.kiotviet.api', {}, our.id);
                    }
                }
            } catch (error) {
                req.core.logger.error(error, "kiotviet error");
            }
        }
        res.json({ok: true, message: "Thành công!"});
    } catch (error) {
        console.log(error);
        res.status(500).json({ok: false, message: 'Lỗi'});
    }
}

ctrl.customer = async function(req, res, next){
    try {
        let data = req.body;
        const Customer = req.db.getModel('wh.customer');
        for(let noti of data.Notifications){
            try {
                for(let item of noti.Data){
                    let customer = await Customer.search([['code', '=', item.Code]]);
                    customer = customer[0];
                    if (customer){
                        customer.name = item.Name;
                        customer.contact_number = item.ContactNumber;
                        customer.email = item.Email;
                        customer.address_raw = item.Address;
                        customer.tax_code = item.TaxCode;
                    }else{
                        customer = {
                            code: item.Code,
                            name: item.Name,
                            contact_number: item.ContactNumber,
                            address_raw: item.Address,
                            email: item.Email,
                            tax_code: item.TaxCode,
                        }
                    }
                    let rs = await Customer.write(customer);
                    if (rs.meta.row_count > 0){
                        req.db.log('system', 'KiotViet - Sync customer', 'warehouse.kiotviet.api', rs, rs.id);
                    }
                }
            } catch (error) {
                req.core.logger.error(error, "kiotviet error");
                req.db.log('system', 'KiotViet - Sync customer error', 'warehouse.kiotviet.error', {msg: error.message});
            }
        }
        res.json({ok: true, message: "Thành công!"});
    } catch (error) {
        console.log(error);
        res.status(500).json({ok: false, message: 'Lỗi'});
    }
}

module.exports = ctrl;
