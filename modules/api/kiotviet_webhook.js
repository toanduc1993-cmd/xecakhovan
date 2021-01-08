const core = require('template-core'), 
stringify = require('csv-stringify'),
moment = require('moment');
var ctrl = {};

ctrl.order = async function(req, res, next){
    try {
        let data = req.body;
        const Inventory = req.db.getModel('wh.inventory');
        const ProductMap = req.db.getModel('wh.3rd_product');
        const Product = req.db.getModel('product');
        for(let noti of data.Notifications){
            console.log(noti);
            if (noti.Action == ''){
                for(let item of noti.Data){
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
                            product: map.product,
                            unit: unit.id
                        });
                    }

                    let invt = {
                        source: 1, //configuration,
                        reference: ref,
                        planned_date: item.PurchaseDate, //day la ngay mua hang. khong phai ngay du kien xuat kho.
                        notes: item.Description,
                        //don xuat k co supplier
                        buyer: {
                            phone: '',
                            address: '',
                        },
                        lines
                    }
                }
            }
        }
        res.json({ok: true, message: "Thành công!"});
    } catch (error) {
        console.log(error);
        res.status(500).json({ok: false, message: error.message});
    }
}


module.exports = ctrl;
