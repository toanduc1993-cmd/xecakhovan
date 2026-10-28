const crypto = require('crypto');
const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/** kv.owner — cấu hình theo chủ hàng: nhóm Telegram BTCOM (YCBS-01 §9.1, SPEC-ycbs01 §10.1). */
class KvOwner extends Model {
    constructor(db){
        super('kv_owner', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            owner: {datatype: DATATYPES.INTEGER, required, unique: true, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            telegram_chat: {datatype: 'VARCHAR(50)', label: 'Nhóm Telegram chủ hàng (chat_id)'},
        }, db);
    }

    permissions(){
        return {read: auth.SUPPORT.id, list: auth.SUPPORT.id, save: auth.SUPPORT.id};
    }

    async list(){
        return (await this.pool.query(
            `SELECT s.id AS owner, s.code, s.name, o.telegram_chat FROM wh_storer s LEFT JOIN kv_owner o ON o.owner = s.id ORDER BY s.code`)).rows;
    }

    async save(owner, telegramChat){
        const chat = String(telegramChat || '').trim();
        if (chat && !/^-?\d{5,20}$/.test(chat)) throw new KvError(CODES.VALIDATION, 'chat_id Telegram là số (nhóm thường bắt đầu bằng -)');
        const before = (await this.pool.query('SELECT telegram_chat FROM kv_owner WHERE owner = $1', [owner])).rows[0] || null;
        await this.pool.query(
            `INSERT INTO kv_owner (id, owner, telegram_chat, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())
             ON CONFLICT (owner) DO UPDATE SET telegram_chat = $3, updated_at = NOW()`, [crypto.randomUUID(), owner, chat || null]);
        await this.db.log(this.user && this.user.username, 'Đổi nhóm Telegram chủ hàng', 'kv.owner', {owner, before, after: chat || null});
        return {owner, telegram_chat: chat || null};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'Dùng kv.owner.save');
    }
}

module.exports = withSchema(KvOwner);
