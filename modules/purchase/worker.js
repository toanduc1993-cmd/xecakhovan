const root = {
    listen: async function(db){
        async function on_inventory_status_changed(data){
            if (data.meta.changed.includes('status')){
                let lock = null;
                try {
                    lock = await db.lock('update-purchase-order-status:' + data.id, 30 * 1000);
                    const Inv = db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
                    const Order = db.getModel('pu.order', {user: {username: 'system', admin: true, party_id: 1}});
                    const OrderInv = db.getModel('pu.order.inventory');
                    const Liability = db.getModel('pu.liability', {user: {username: 'system', admin: true}});
                    let inv = await Inv.findById(data.id);
                    if (inv.status == Inv.statuses.COMPLETED.id){
                        let map = await OrderInv.first([['inventory', '=', data.id]]);
                        if (map){
                            await Order._might_set_status(map.id, Order.STATUS.RECEIVED, 'Tự động cập nhật trạng thái theo phiếu nhập');
                        }

                        //set ngày hiệu lực và cập nhật trạng thái nếu cần.
                        let liabilities = await Liability.first([['inventory', '=', inv.id]]);
                        if (liabilities){
                            //set effective date
                            let ef = await Inv.get_effective_date(inv.id);
                            await Liability._write({
                                id: liabilities.id,
                                effective_date: ef.receive_date
                            });
                            //set issued quantity
                            let created = await Liability.count_created(liabilities.purchase_order);
                            let pending = created.find(l => l.qty_max > l.quantity);
                            if (!pending){
                                //toan bo dong da duoc tao y/c xuat kho.
                                let inventories = await Liability.search([['purchase_order', '=', liabilities.purchase_order]], {
                                    includes: ['inventory'],
                                    fields: ['inventory.status']
                                });
                                pending = inventories.find(iv => iv.inventory_status < Inv.statuses.COMPLETED.id);
                                if (!pending){
                                    await Order._might_set_status(liabilities.purchase_order, Order.STATUS.RECEIVED, 'Tự động cập nhật trạng thái theo phiếu nhập');
                                }else{
                                    await Order._might_set_status(liabilities.purchase_order, Order.STATUS.RECEIVED_PARTLY, 'Tự động cập nhật trạng thái theo phiếu nhập');
                                }
                            }else{
                                await Order._might_set_status(liabilities.purchase_order, Order.STATUS.RECEIVED_PARTLY, 'Tự động cập nhật trạng thái theo phiếu nhập');
                            }
                        }
                    }
                    if (inv.status == Inv.statuses.SHIPPED.id){
                        const ReturnOrderInv = db.getModel('pu.order.return.inventory');
                        const ReturnOrder = db.getModel('pu.order.return', {user: {username: 'system', admin: true}});
                        let map = await ReturnOrderInv.first([['inventory', '=', inv.id]]);
                        if (map){
                            await ReturnOrder._write({
                                id: map.id,
                                status: ReturnOrder.status.RECEIVED
                            }).catch(e => {
                                db.app.logger.error({err: e.message}, 'purchase worker error');
                            });
                        }
                    }
                    lock.unlock();
                } catch (error) {
                    if (lock){
                        lock.unlock();
                    }
                    db.app.logger.error({err: error.message}, 'purchase worker error');
                }
            }
        }
        db.on('wh.inventory:update', on_inventory_status_changed);
    }
}

module.exports = root;