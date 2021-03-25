
async function execute(context){
    try{
        const db = context.db;
        const Client = require('../lib/kiotviet_client');
        const client = new Client(db);
        await client.init();
        const ProductMap = db.getModel('wh.3rd_product');
        const Product = db.getModel('product');
        //dangerous action.
        //the inventory model is now run under admin role.
        const Inventory = db.getModel('wh.inventory', {user: {admin: true, username: 'system'}});
        const Settings = db.getModel('res.setting');
        const Warehouse = db.getModel('wh.warehouse');
        let args = {
            size: 100,
            start_id: 0
        };
        for(let i=0; i<context.args; i++){
            if (context.args[i] == '--size' && context.args[i+1]){
                args.size = parseInt(context.args[i+1]);
            }
            if (context.args[i] == '--start' && context.args[i+1]){
                args.start_id = parseInt(context.args[i+1]);
            }
        }
        
        let orders = await client.order_suppliers({status: 1, pageSize: args.size});
        let blh = await Warehouse.search([['type', '=', 'blackhole']]);
        for(let order of orders.data){
            try {
                if (args.start_id && args.start_id > order.id) continue;
                let ref = "KV-"+order.code;
                let exist = await Inventory.count([['reference', '=', ref]]);
                if (exist == 0){
                    //create new one for this.
                    let owner = await Settings.readInt('wh.kiotviet-branch.owner.' + order.branchId).catch(e => {});
                    if (!owner){
                        continue;
                    }
                    let dst = await Settings.readInt('wh.kiotviet-branch.' + order.branchId).catch(e => {});
                    let lines = [];
                    for(let line of order.orderSupplierDetails){
                        let product_info = await client.product(line.productId);
                        let map = await ProductMap.get_product_id('ibsdc', product_info.code);
                        if (!map){
                            continue;
                        }
                        let unit = await Product.get_base_unit(map.product);
                        lines.push({
                            quantity: line.quantity,
                            price: line.price,
                            discount: line.discount,
                            discount_ratio: 0,
                            product: map.product,
                            unit: unit.id
                        });
                    }
                    let inv = {
                        reference: ref,
                        status: Inventory.statuses.DRAFT.id,
                        source: blh[0].id,
                        destination: dst,
                        planned_date: order.orderDate,
                        notes: order.description,
                        operation: Inventory.operations.RECEIVE.id,
                        type: 10,
                        state: 0,
                        owner,
                        supplier: 1,
                        createdby: 'kiotviet',
                        lines,
                    }
                    await Inventory.write(inv);
                }
            } catch (error) {
                console.log(error)
                db.log('system', 'ERROR: Tạo phiếu nhập - ' + error.message, 'warehouse.kiotviet.api', error);
            }
        }
    }catch(e){
        console.log(e);
    }
}

module.exports = {
    execute
}