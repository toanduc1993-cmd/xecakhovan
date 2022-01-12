const BtcomV3 = require("../../services/btcom_v3");

var btcomv3;
const root = {
    listen: async function(db){
        btcomv3 = new BtcomV3(db.app.config.btcom_v3);
        async function on_inventory_status_changed(data){
            if (data.meta.changed.includes('status')){
                let lock = null;
                try {
                    lock = await db.lock('update-sale-order-status:' + data.id, 30 * 1000);
                    const Inv = db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
                    let inv = await Inv.findById(data.id);
                    if (inv.status == Inv.statuses.SHIPPED.id){
                        btcomv3.confirm_issue({
                            order: inv.code,
                            notes: inv.notes,
                            meta: {
                                user: '' //currently no info
                            }
                        })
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