const root = {
    listen: async function(db){
        async function on_inventory_status_changed(data){
            if (data.meta.changed.includes('status')){
                let lock = null;
                try {
                    lock = await db.lock('update-purchase-order-status:' + data.id, 30 * 1000);
                    const Inv = db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
                    const Order = db.getModel('pu.order');
                    const OrderInv = db.getModel('pu.order.inventory');
                    let inv = await Inv.findById(data.id);
                    if (inv.status == Inv.statuses.COMPLETED.id){
                        let map = await OrderInv.findOne([['inventory', '=', data.id]]);
                        await Order._might_set_status(map.id, Order.STATUS.RECEIVED, 'Tự động cập nhật trạng thái theo phiếu nhập');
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