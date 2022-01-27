const BtcomV3 = require("../../services/btcom_v3");

var btcomv3;
const root = {
    listen: async function(db){
        btcomv3 = new BtcomV3(db.app.config.btcom_v3);
        async function on_inventory_status_changed(data){
            if (data.meta.changed.includes('status')){
                try {
                    const Inv = db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
                    let inv = await Inv.findById(data.id);
                    if (inv.status == Inv.statuses.SHIPPED.id){
                        if (inv.meta && inv.meta.btcom_v3_code){
                            btcomv3.confirm_issue({
                                code: inv.meta.btcom_v3_code,
                                notes: inv.notes,
                                meta: {
                                    user: data.meta.user
                                }
                            })
                        }
                    }else if (inv.status == Inv.statuses.COMPLETED.id){
                        if (inv.meta && inv.meta.btcom_v3_code){
                            btcomv3.confirm_received({
                                code: inv.meta.btcom_v3_code,
                                notes: inv.notes,
                                meta: {
                                    user: data.meta.user
                                }
                            })
                        }
                    }

                } catch (error) {
                    console.log(error);
                }
            }
        }
        db.on('wh.inventory:update', on_inventory_status_changed);
    }
}

module.exports = root;