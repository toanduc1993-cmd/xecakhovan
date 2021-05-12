const root = {
    listen: async function(db){
        async function on_inventory_status_changed(data){
            if (data.meta.changed.includes('status')){
                let lock = null;
                try {
                    lock = await db.lock('update-sale-order-status:' + data.id, 30 * 1000);
                    const Inv = db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
                    const Order = db.getModel('sale.order');
                    const OrderInv = db.getModel('sale.order.inventory');
                    let inv = await Inv.findById(data.id);
                    if (inv.status == Inv.statuses.SHIPPED.id){
                        let map = await OrderInv.findOne([['inventory', '=', data.id]]);
                        await Order._might_set_status(map.id, Order.STATUS.ISSUED, 'Tự động cập nhật trạng thái theo phiếu xuất');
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