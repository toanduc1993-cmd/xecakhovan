const root = {
    listen: async function(db){
        async function on_purchase_order_status_changed(data){
            if (data.meta.changed.includes('status')){
                db.app.logger.debug(data, "purchase order status changed")
                let lock = null;
                try {
                    lock = await db.lock('oem-update-order-list:' + data.id, 30 * 1000);
                    
                    const Order = db.getModel('pu.order', {user: {username: 'system', admin: true, party_id: 1}});
                    const OrderLine = db.getModel('pu.order.line');
                    const OEMOrder = db.getModel('oem.order');
                    const BOM = db.getModel('oem.bom');
                    const Product = db.getModel('product');
                    const order = await Order.findById(data.id);

                    async function calc_quantity(owner, ref, product, product_facturing){
                        let sql = `SELECT 
                            SUM(l.qty_base * m.quantity / m.finished_qty) as quantity
                        FROM pu_order_line AS l
                        JOIN pu_order AS o ON l.order_id = o.id
                        LEFT JOIN oem_bill_of_materials AS m ON l.product = m.product
                        WHERE o.type = 'OEM' AND o.status < 80 AND o.status >= 30 
                            AND LOWER(o.reference) = $1 
                            AND m.material = $2 
                            AND o.owner = $3
                            AND m.product = $4`;
                        let {rows} = await db.pool.query({text: sql, values: [ref, product, owner, product_facturing]});
                        let row = rows[0];
                        if (row && row.quantity > 0){
                            return row;
                        }
                        return {quantity: 0}
                    }

                    if (OEMOrder.can_build_material(order)){
                        db.app.logger.debug({ref: order.reference}, "update material")
                        let lines = await OrderLine.search([['order_id', '=', order.id]]);
                        if (order.reference){
                            const ref = order.reference.toLowerCase().trim();
                            for(let line of lines){
                                let bom = await BOM.search([['product', '=', line.product]]);
                                for(let m of bom){
                                    let current = await OEMOrder.first([
                                        ['owner', '=', order.owner], 
                                        ['plan_code', '=', ref],
                                        ['product', '=', m.material],
                                        ['product_facturing', '=', line.product]
                                    ]);
                                    let material = await calc_quantity(
                                        order.owner, 
                                        ref, 
                                        m.material,
                                        line.product);
                                    db.app.logger.debug({
                                        item: current,
                                        to_quantity: material
                                    }, "should update material")
                                    if (current){
                                        await OEMOrder.write({
                                            id: current.id,
                                            quantity: material.quantity
                                        });
                                    }else{
                                        let base_unit = await Product.get_base_unit(m.material);
                                        await OEMOrder.write({
                                            owner: order.owner,
                                            plan_code: ref,
                                            product: m.material,
                                            product_facturing: line.product,
                                            attrition: m.attrition,
                                            quantity: material.quantity,
                                            qty_ordered: 0,
                                            unit: base_unit.id,
                                        });
                                    }
                                }
                            }
                        }
                    }
                    lock.unlock();
                } catch (error) {
                    if (lock){
                        lock.unlock();
                    }
                    db.app.logger.error({err: error.message}, 'oem worker error');
                }
            }
        }
        db.on('pu.order:update', on_purchase_order_status_changed);
    }
}

module.exports = root;