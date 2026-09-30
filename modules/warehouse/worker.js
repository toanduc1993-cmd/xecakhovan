const BtcomV3 = require("../../services/btcom_v3");
const { INV_STATUSES, INV_OPERATIONS, COMBO_ORDER_STATUSES } = require("./models/const");

var btcomv3;
const V3_DA_XUAT_KHO = 14;
const V3_DA_NHAN_HANG = 18;

const root = {
    listen: async function(db){
        // Đồng bộ BTCOM v3 chỉ bật khi có config.btcom_v3.url. Bản clone XECA Kho vận không khai
        // báo -> không khởi tạo client, không xử lý/không đẩy job (ADR XK-0001).
        const v3_enabled = !!(db.app.config.btcom_v3 && db.app.config.btcom_v3.url);
        if (v3_enabled){
            btcomv3 = new BtcomV3(db.app.config.btcom_v3);
        }else{
            db.app.logger.info('btcom_v3 not configured, inventory sync to BTCOM v3 disabled');
        }
        const SyncQueue = db.queue('btcomv3');
        if (v3_enabled) SyncQueue.process(async (job) => {
            try {
                const Inv = db.getModel('wh.inventory', {user: {username: 'system', admin: true}});
                const InvLine = db.getModel("wh.inventory.line");
                let data = job.data;
                let inv = await Inv.findById(data.id);
                if (inv.status == Inv.statuses.SHIPPED.id){
                    if (inv.meta && inv.meta.btcom_v3_code){
                        let line = await InvLine.first([
                            ['inventory', '=', inv.id],
                            ['status', '=', InvLine.statuses.SHIPPED.id]
                        ]);
                        //ycxk xuất phát từ v3. chỉ xác nhận mà thôi.
                        let res = await btcomv3.confirm_issue({
                            code: inv.meta.btcom_v3_code,
                            notes: inv.notes,
                            issue_date: line.ship_date,
                            meta: {
                                user: data.meta.user
                            }
                        })
                        if (!res.ok){
                            await db.log('system', 'Push v3.btcom Error', 'v3.btcom.error', {
                                res,
                                action: 'confirm_issue',
                                payload: {
                                    code: inv.meta.btcom_v3_code,
                                    notes: inv.notes,
                                    issue_date: line.ship_date,
                                    meta: {
                                        user: data.meta.user
                                    }
                                }
                            }, inv.id);
                            throw new Error(res.message);
                        }
                        await db.log('system', 'Push v3.btcom Ok', 'v3.btcom', {res}, inv.id);
                    } else {
                        //xuat tra hang
                        const Setting = db.getModel("res.setting");
                        const owner = await Setting.readInt("btcom.v3.owner", 0);
                        if (inv.owner == owner){
                            if (inv.meta && inv.meta.btcom_v3_code){
                                return;
                            }
                            let lines = await InvLine.search([
                                    ['inventory', '=', inv.id],
                                    ['status', '=', InvLine.statuses.SHIPPED.id]
                                ], {
                                includes: ['product'],
                                fields: ['*', 'product.code']
                            });
                            if (inv.type == 23){
                                if (inv.meta && inv.meta.return_from){
                                    let oinv = await Inv.findById(inv.meta.return_from);
                                    let res = await btcomv3.modify_receive({
                                        code: oinv.meta.btcom_v3_receive_code,
                                        ref: inv.code,
                                        notes: inv.notes,
                                        destination: inv.destination,
                                        issue_date: lines[0].ship_date,
                                        items: lines.map(l => {
                                            return {
                                                product_code: l.product_code,
                                                price: l.price,
                                                quantity: l.qty_base
                                            }
                                        }),
                                        meta: {
                                            user: data.meta.user
                                        }
                                    });
                                    if (res.ok){
                                        if (!inv.meta){
                                            inv.meta = {};
                                        }
                                        await db.log('system', 'Push v3.btcom Ok', 'v3.btcom', {res}, inv.id);
                                        return Inv._write({
                                            id: inv.id,
                                            meta: Object.assign(inv.meta, {btcom_v3_code: res.code})
                                        })
                                    }else{
                                        await db.log('system', 'Push v3.btcom Error', 'v3.btcom.error', {
                                            res,
                                            action: 'modify_receive'
                                        }, inv.id);
                                        throw new Error(res.message);
                                    }
                                }
                            }else {
                                if (inv.meta && inv.meta.btcom_v3_code){
                                    //khong day tiep don nay nua.
                                    return;
                                }
                                //chi lay duoc chu hang cuoi cung ma thoi.
                                let destination_code = 'TONGKHOAO';
                                let destination = null;
                                let status = V3_DA_XUAT_KHO;
                                if (inv.operation == Inv.operations.INTERNAL.id){
                                    destination = inv.destination;
                                    destination_code = null;
                                }else if (inv.meta && inv.meta.received_owner){
                                    //day la truong hop doi chu hang.
                                    const Storer = db.getModel("wh.storer", {user: {username: 'system', admin: true}});
                                    const Owner = await Storer.findById(inv.meta.received_owner);
                                    destination_code = 'KHOAO_' + Owner.code;
                                    status = V3_DA_NHAN_HANG;
                                }
                                /**
                                 * Notes: truong hợp đổi chủ hàng thì trạng thái phiếu cần là đã nhận
                                 * trường hợp xuất điều chuyển bt thì trạng thái là đã xuất kho hàng đi đường.
                                 * trường hợp điều chuyển bình thường thì kho truyền cả kho đích và bên v3 sẽ lấy map
                                 */
                                let res = await btcomv3.create_issue({
                                    ref: inv.code,
                                    notes: [inv.code, inv.notes, Inv.type_text(inv.type)].filter(i => !!i).join(" "),
                                    source: inv.source,
                                    destination,
                                    destination_code,
                                    status,
                                    issue_date: lines[0].ship_date,
                                    items: lines.map(l => {
                                        return {
                                            product_code: l.product_code,
                                            price: l.price,
                                            quantity: l.qty_base
                                        }
                                    }),
                                    meta: {
                                        user: data.meta.user
                                    }
                                })
                                if (res.ok){
                                    if (!inv.meta){
                                        inv.meta = {};
                                    }
                                    await db.log('system', 'Push v3.btcom Ok', 'v3.btcom', {res}, inv.id);
                                    return Inv._write({
                                        id: inv.id,
                                        meta: Object.assign(inv.meta, {btcom_v3_code: res.code})
                                    })
                                }else{
                                    await db.log('system', 'Push v3.btcom Error', 'v3.btcom.error', {
                                        res,
                                        action: 'create_issue'
                                    }, inv.id);
                                    throw new Error(res.message);
                                }
                            }
                        }
                    }
                }else if (inv.status == Inv.statuses.COMPLETED.id){
                    const InvLine = db.getModel("wh.inventory.line");
                    if (inv.meta && inv.meta.btcom_v3_code){
                        let line = await InvLine.first([
                            ['inventory', '=', inv.id],
                            ['status', '=', InvLine.statuses.RECEIVED.id]
                        ]);
                        //cac đơn xuất phát từ v3
                        let res = await btcomv3.confirm_received({
                            code: inv.meta.btcom_v3_code,
                            notes: inv.notes,
                            receive_date: line.receive_date,
                            meta: {
                                user: data.meta.user
                            }
                        })
                        if (!res.ok){
                            await db.log('system', 'Push v3.btcom Error', 'v3.btcom.error', {
                                res,
                                action: 'confirm_receive'
                            }, inv.id);
                            throw new Error(res.message);
                        }
                        await db.log('system', 'Push v3.btcom Ok', 'v3.btcom', {res}, inv.id);
                    } else{
                        //các đơn không xuất phát từ v3
                        //type == 10: chi nhap kho ton kho
                        if (inv.operation == Inv.operations.RECEIVE.id){
                            const Setting = db.getModel("res.setting");
                            
                            let owner = await Setting.readInt("btcom.v3.owner", 0);
                            if (inv.owner == owner){
                                if (inv.meta && inv.meta.btcom_v3_receive_code){
                                    //don nay da day sang v3. khong day lai nua.
                                    return;
                                }
                                let lines = await InvLine.search([
                                        ['inventory', '=', inv.id],
                                        ['status', '=', InvLine.statuses.RECEIVED.id]
                                    ], {
                                    includes: ['product'],
                                    fields: ['*', 'product.code']
                                });
                                let res = await btcomv3.create_receive({
                                    code: inv.code,
                                    notes: [inv.code, inv.notes, Inv.type_text(inv.type)].filter(i => !!i).join(" "),
                                    destination: inv.destination,
                                    receive_date: lines[0].receive_date,
                                    items: lines.map(l => {
                                        return {
                                            product_code: l.product_code,
                                            price: l.price,
                                            quantity: l.qty_base
                                        }
                                    }),
                                    meta: {
                                        user: data.meta.user
                                    }
                                })
                                if (res.ok){
                                    if (!inv.meta){
                                        inv.meta = {};
                                    }
                                    await db.log('system', 'Push v3.btcom Ok', 'v3.btcom', {res}, inv.id);
                                    return Inv._write({
                                        id: inv.id,
                                        meta: Object.assign(inv.meta, {btcom_v3_receive_code: res.code})
                                    })
                                }else{
                                    await db.log('system', 'Push v3.btcom Error', 'v3.btcom.error', {
                                        res,
                                        action: 'create_receive'
                                    }, inv.id);
                                    throw new Error(res.message);
                                }
                            }
                        }
                    }
                }
                return true;
            } catch (error) {
                db.app.logger.error({err: error.message}, 'warehouse worker error');
                throw error;
            }
        })

        async function handle_combo_order(inv){
            try {
                const ComboOrder = db.getModel('combo.order', {user: {admin: true, username: 'sys'}});
                if (inv.status == INV_STATUSES.SHIPPED.id){
                    //đã xuất kho xong
                    await ComboOrder._write({
                        id: inv.meta.combo_order_id,
                        status: COMBO_ORDER_STATUSES.ISSUED,
                    })
                }else if (inv.status == INV_STATUSES.COMPLETED.id && inv.operation == INV_OPERATIONS.RECEIVE.id){
                    //đã nhập kho xong
                    await ComboOrder._write({
                        id: inv.meta.combo_order_id,
                        status: COMBO_ORDER_STATUSES.RECEIVED
                    })
                }
            } catch (error) {
                db.app.logger.error({err: error.message}, 'warehouse worker error');
            }
        }

        async function on_inventory_status_changed(data){
            // Listener của EventEmitter: lỗi không bắt ở đây là unhandled rejection -> sập tiến trình
            // (vd sự kiện model:change của hệ thống khác dùng chung Redis, phiếu không có trong DB này).
            try {
                await _on_inventory_status_changed(data);
            } catch (e){
                db.app.logger.error({err: e.message, id: data && data.id}, 'warehouse worker: inventory status handler failed');
            }
        }
        async function _on_inventory_status_changed(data){
            if (data.meta.changed.includes('status')){
                const Inv = db.getModel('wh.inventory', {user: {admin: true, username: 'sys'}});
                const inv = await Inv.findById(data.id);
                if (v3_enabled) db.addJob(SyncQueue, data, {
                    attempts: 5,
                    jobId: `sync-btcom-inventory-${data.id}-${inv.status}`,
                    removeOnFail: true,
                    removeOnComplete: true,
                });
                if (inv.meta.combo_order_id){
                    handle_combo_order(inv);
                }
            }
        }
        db.on('wh.inventory:update', on_inventory_status_changed);

        // Owner-transfer (type=24) retry worker — replays the RECEIVE-creation step
        // when the post-SHIP sync failed. Idempotent via original_inv_id column + UNIQUE
        // partial index (see WhInventory._handle_owner_transfer and migration
        // 1776819878532_wh-inventory-original-inv-id).
        const OwnerTransferRetryQueue = db.queue('wh-owner-transfer-retry');
        OwnerTransferRetryQueue.process(async (job) => {
            const { inv_id, owner, user } = job.data;
            const Inv = db.getModel('wh.inventory', {user: {username: user || 'system', admin: true}});
            const inv = await Inv.findById(inv_id);
            if (!inv) {
                db.app.logger.warn({inv_id}, 'owner-transfer retry: source inventory not found');
                return;
            }
            if (inv.type !== 24) {
                db.app.logger.warn({inv_id, type: inv.type}, 'owner-transfer retry: type mismatch, skipping');
                return;
            }
            // Rebuild "changes" from lines that were SHIPPED for this inv.
            const InvLine = db.getModel('wh.inventory.line');
            const Unit = db.getModel('res.unit');
            const changes = await InvLine.search([
                ['inventory', '=', inv_id],
                ['status', '=', InvLine.statuses.SHIPPED.id],
            ]);
            await Inv._handle_owner_transfer(inv, changes, {owner}, Unit);
        });
    }
}

module.exports = root;