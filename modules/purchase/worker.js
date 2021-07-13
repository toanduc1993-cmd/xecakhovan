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
                    let inv = await Inv.findById(data.id);
                    if (inv.status == Inv.statuses.COMPLETED.id){
                        let map = await OrderInv.first([['inventory', '=', data.id]]);
                        if (map){
                            await Order._might_set_status(map.id, Order.STATUS.RECEIVED, 'Tự động cập nhật trạng thái theo phiếu nhập');
                        }else{
                        }
                    }
                    if (inv.status == Inv.statuses.SHIPPED.id){
                        const ReturnOrderInv = db.getModel('pu.order.return.inventory');
                        const ReturnOrder = db.getModel('pu.order.return', {user: {username: 'system', admin: true}});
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
        db.on('wh.inventory:update', on_inventory_status_changed);
    }
}

module.exports = root;