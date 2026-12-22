/**
 * Lấy provider cho module xeca-khovan theo cơ chế sys.service.provider của Lilog.
 * id bản ghi provider đọc từ res.setting (đổi được trên UI, không cần redeploy):
 *   xeca-khovan.lilog.provider     (mặc định 'xeca-lilog-btcom')
 *   xeca-khovan.telegram.provider  (mặc định 'telegram')
 *   xeca-khovan.fcm.provider       (mặc định 'xeca-fcm')
 *   xeca-khovan.zalo.provider      (mặc định 'xeca-zalo-bot')
 */
const SETTING = {
    LILOG: 'xeca-khovan.lilog.provider',
    TELEGRAM: 'xeca-khovan.telegram.provider',
    FCM: 'xeca-khovan.fcm.provider',
    ZALO: 'xeca-khovan.zalo.provider',
};
const DEFAULT_ID = {
    [SETTING.LILOG]: 'xeca-lilog-btcom',
    [SETTING.TELEGRAM]: 'telegram',
    [SETTING.FCM]: 'xeca-fcm',
    [SETTING.ZALO]: 'xeca-zalo-bot',
};

async function readSetting(db, id){
    const rs = await db.pool.query('SELECT _value FROM res_setting WHERE id = $1', [id]);
    const v = rs.rowCount ? rs.rows[0]._value : null;
    return v && v !== '-' ? v : null;
}

/** @returns provider instance hoặc null nếu chưa có bản ghi / model provider chưa nạp. */
async function getProvider(db, settingId){
    if (!db.hasModel || !db.hasModel('sys.service.provider')) return null;
    const id = (await readSetting(db, settingId)) || DEFAULT_ID[settingId];
    // get_provider của Lilog ghi log mức error khi không có bản ghi -> kiểm tra trước, trả null êm.
    const exist = await db.pool.query('SELECT 1 FROM sys_service_provider WHERE id = $1', [id]);
    if (exist.rowCount === 0) return null;
    return db.getModel('sys.service.provider').get_provider(id);
}

module.exports = {SETTING, DEFAULT_ID, readSetting, getProvider};
