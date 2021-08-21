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
                    let inv = await Inv.findById(data.id);
                    if (inv.status == Inv.statuses.SHIPPED.id){
                        let map = await OrderInv.findOne([['inventory', '=', data.id]]);
                        await Order._might_set_status(map.id, Order.STATUS.ISSUED, 'Tự động cập nhật trạng thái theo phiếu xuất');
                    }
                    if (inv.status == Inv.statuses.COMPLETED.id){
                        const ReturnOrderInv = db.getModel('sale.order.return.inventory');
                        const ReturnOrder = db.getModel('sale.order.return', {user: {username: 'system', admin: true}});
                        let map = await ReturnOrderInv.first([['inventory', '=', inv.id]]);
                        if (map){
                            await ReturnOrder.write({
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
                    console.log(error);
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
                    let torder = await TOrder.findById(data.id);
                    let map = await OrderTO.first([['id', '=', data.id]]);
                    if (map){
                        if (torder.status == TOrder.statuses.PICKED.id){
                            await Order._might_set_status(map.sale_order, Order.STATUS.SHIP_STARTED, 'Tự động theo vận đơn');
                        }else if (torder.status == TOrder.statuses.DELIVERED.id){
                            await Order._might_set_status(map.sale_order, Order.STATUS.SHIP_COMPLETED, 'Tự động theo vận đơn');
                        }else if (torder.status == TOrder.statuses.COMPLETED.id){
                            await Order._might_set_status(map.sale_order, Order.STATUS.SHIP_COMPLETED, 'Tự động theo vận đơn');
                        }
                    }
                    lock.unlock();
                } catch (error) {
                    if (lock){
                        lock.unlock();
                    }
                    console.log(error);
                }
            }
        }
        db.on('wh.inventory:update', on_inventory_status_changed);
        db.on('tp.order:update', on_tporder_status_changed);
    }
}

module.exports = root;