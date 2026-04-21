const root = {
    listen: async function(db){
        async function on_inventory_status_changed(data){
            if (data.meta.changed.includes('status')){
                let lock = null;
                try {
                    lock = await db.lock('update-sale-order-status:' + data.id, 30 * 1000);
                    const Inv = db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
                    const Order = db.getModel('sale.order', {user: {username: 'system', admin: true}});
                    const OrderInv = db.getModel('sale.order.inventory', {user: {username: 'system', admin: true}});
                    const Liability = db.getModel('sale.liability', {user: {username: 'system', admin: true}});
                    let inv = await Inv.findById(data.id);
                    if (inv.status == Inv.statuses.SHIPPED.id){
                        let map = await OrderInv.first([['inventory', '=', data.id]]);
                        if (map){
                            await Order._might_set_status(map.id, Order.STATUS.ISSUED, 'Tự động cập nhật trạng thái theo phiếu xuất');
                        }
                        let liabilities = await Liability.first([['inventory', '=', inv.id]]);
                        if (liabilities){
                            //set effective date
                            let ef = await Inv.get_effective_date(inv.id);
                            await Liability._write({
                                id: liabilities.id,
                                effective_date: ef.ship_date
                            });
                            Liability.log.info({
                                id: liabilities.id,
                                effective_date: ef.ship_date
                            }, 'Effective date set');
                            //Nếu còn tiền cọc thì thanh toán luôn.
                            await Liability.pay_from_prepaid(liabilities);

                            //set issued quantity
                            let created = await Liability.count_created(liabilities.sale_order);
                            let pending = created.find(l => l.qty_max > l.quantity);
                            if (!pending){
                                //toan bo dong da duoc tao y/c xuat kho.
                                let inventories = await Liability.search([['sale_order', '=', liabilities.sale_order]], {
                                    includes: ['inventory'],
                                    fields: ['inventory.status']
                                });
                                pending = inventories.find(iv => iv.inventory_status < Inv.statuses.SHIPPED.id);
                                if (!pending){
                                    await Order._might_set_status(liabilities.sale_order, Order.STATUS.ISSUED, 'Tự động cập nhật trạng thái theo phiếu xuất');
                                }else{
                                    await Order._might_set_status(liabilities.sale_order, Order.STATUS.ISSUED_PARTLY, 'Tự động cập nhật trạng thái theo phiếu xuất');
                                }
                            }else{
                                await Order._might_set_status(liabilities.sale_order, Order.STATUS.ISSUED_PARTLY, 'Tự động cập nhật trạng thái theo phiếu xuất');
                            }
                        }
                    }
                    if (inv.status == Inv.statuses.COMPLETED.id){
                        const ReturnOrderInv = db.getModel('sale.order.return.inventory');
                        const ReturnOrder = db.getModel('sale.order.return', {user: {username: 'system', admin: true}});
                        let map = await ReturnOrderInv.first([['inventory', '=', inv.id]]);
                        if (map){
                            await ReturnOrder._write({
                                id: map.id,
                                status: ReturnOrder.status.RECEIVED
                            }).catch(e => {});
                        }
                    }
                    lock.unlock();
                } catch (error) {
                    if (lock){
                        lock.unlock();
                    }
                    db.app.logger.error({err: error.message}, 'worker error');
                }
            }
        }
        async function on_tporder_status_changed(data){
            if (data.meta.changed.includes('status')){
                let lock = null;
                try {
                    let context = {user: {username: 'system', admin: true}}
                    lock = await db.lock('update-sale-order-status:' + data.id, 30 * 1000);
                    const Order = db.getModel('sale.order', context);
                    const OrderTO = db.getModel('sale.tp.order');
                    const TOrder = db.getModel('tp.order', context);
                    const Liability = db.getModel('sale.liability', context);
                    let torder = await TOrder.findById(data.id);
                    let map = await OrderTO.first([['tp_order', '=', data.id]]);
                    if (map){
                        let status = Order.STATUS.SHIP_PARTLY;
                        let created = await Liability.count_created(map.sale_order);
                        let pending = created.find(l => l.qty_max > l.quantity);
                        if (!pending){
                            let tporders = await OrderTO.search([['sale_order', '=', map.sale_order]], {
                                includes: ['tp_order'],
                                fields: ['tp_order.status']
                            });
                            pending = tporders.find(o => o.tp_order_status != TOrder.statuses.DELIVERED.id
                                                        && o.tp_order_status != TOrder.statuses.COMPLETED.id
                                                        && o.tp_order_status != TOrder.statuses.CANCELLED.id);
                            if (!pending){
                                //can please here
                                status = Order.STATUS.SHIP_COMPLETED;
                            }
                        }
                        //need in case there are multiple order/inventory
                        if (torder.status == TOrder.statuses.PICKED.id){
                            await Order._might_set_status(map.sale_order, Order.STATUS.SHIP_STARTED, 'Tự động theo vận đơn');
                        }else if (torder.status == TOrder.statuses.DELIVERED.id
                            || torder.status == TOrder.statuses.COMPLETED.id){
                            await Order._might_set_status(map.sale_order, status, 'Tự động theo vận đơn');
                        }else if (torder.status == TOrder.statuses.DELIVERY_FAILED.id){
                            await Order._might_set_status(map.sale_order, Order.STATUS.SHIP_FAILED, 'Tự động theo vận đơn');
                        }
                    }
                    lock.unlock();
                } catch (error) {
                    if (lock){
                        lock.unlock();
                    }
                    db.app.logger.error({err: error.message}, 'worker error');
                }
            }
        }

        db.on('wh.inventory:update', on_inventory_status_changed);
        db.on('tp.order:update', on_tporder_status_changed);
    }
}

module.exports = root;