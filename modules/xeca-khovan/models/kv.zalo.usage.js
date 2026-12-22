const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const zalo = require('../lib/zalo');
const {getProvider, readSetting, SETTING, DEFAULT_ID} = require('../lib/providers');
const {fmtTime} = require('../lib/notifier');
const required = true;

/**
 * kv.zalo.usage — số tin bot Zalo đã gửi mỗi tháng (giờ Việt Nam) + thao tác màn Quản trị nhóm Zalo vận hành
 * (SPEC-zalo-bot-nhom): xem trạng thái bot (getMe), lưu thiết lập, gửi tin thử.
 */
class KvZaloUsage extends Model {
    constructor(db){
        super('kv_zalo_usage', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            month: {datatype: 'VARCHAR(7)', required, unique: true, label: 'Tháng (YYYY-MM, giờ Việt Nam)'},
            sent: {datatype: DATATYPES.INTEGER, required, default: '0', label: 'Số tin đã gửi'},
            failed: {datatype: DATATYPES.INTEGER, required, default: '0', label: 'Số lần gửi lỗi'},
            last_error: {datatype: DATATYPES.STRING, label: 'Lỗi gần nhất'},
            last_error_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Lỗi lúc'},
            quota_at: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Zalo báo hết hạn mức lúc'},
        }, db);
    }

    permissions(){
        return {read: auth.MANAGE.id, list: auth.MANAGE.id, status: auth.MANAGE.id, save: auth.MANAGE.id, test_send: auth.MANAGE.id};
    }

    async _provider(){
        const id = (await readSetting(this.db, SETTING.ZALO)) || DEFAULT_ID[SETTING.ZALO];
        return {id, bot: await getProvider(this.db, SETTING.ZALO)};
    }

    /** Thiết lập, bản ghi provider, trạng thái bot (getMe — chỉ khi mode=bot), số tin tháng này. Không trả mã bot. */
    async status(){
        const cfg = await zalo.config(this.db);
        const {id, bot} = await this._provider();
        const out = {enabled: cfg.enabled, ops_group: cfg.group || '', ops_events: cfg.events, provider: {id, exists: !!bot},
            usage: await zalo.usage(this.db), quota_basic: zalo.BASIC_MONTHLY_QUOTA, bot: null};
        if (bot){
            out.provider.mode = bot.opts && bot.opts.mode;
            if (out.provider.mode === 'bot'){
                try {
                    const me = await bot.getMe();
                    out.bot = {ok: true, name: me.display_name || me.account_name || '', account_name: me.account_name || '',
                        account_type: me.account_type || '', can_join_groups: me.can_join_groups};
                } catch (e){
                    out.bot = {ok: false, error: e.message};
                }
            }
        }
        return out;
    }

    /** Lưu thiết lập nhóm Zalo: {enabled, ops_group, ops_events}. */
    async save(input = {}){
        const group = String(input.ops_group == null ? '' : input.ops_group).trim();
        if (group && !/^[A-Za-z0-9_-]{5,64}$/.test(group)){
            throw new KvError(CODES.VALIDATION, 'chat.id nhóm Zalo chỉ gồm chữ, số, dấu - và _ (vd zgr-…), lấy bằng scripts/xk/zalo-bot-thu.js nhom');
        }
        const events = input.ops_events === 'all' ? 'all' : 'important';
        const enabled = input.enabled === true || input.enabled === 'true';
        if (enabled && !group) throw new KvError(CODES.VALIDATION, 'Nhập chat.id nhóm Zalo trước khi bật');
        const before = await zalo.config(this.db);
        const values = {[zalo.SETTINGS.ENABLED]: String(enabled), [zalo.SETTINGS.GROUP]: group || '-', [zalo.SETTINGS.EVENTS]: events};
        for (const [id, value] of Object.entries(values)){
            const rs = await this.pool.query('UPDATE res_setting SET _value = $2, updated_at = NOW() WHERE id = $1', [id, value]);
            if (!rs.rowCount) throw new KvError(CODES.VALIDATION, `Chưa có thiết lập ${id} — khởi động lại máy chủ để module tạo thiết lập`);
        }
        await this.db.log(this.user && this.user.username, 'Đổi thiết lập nhóm Zalo vận hành', 'kv.zalo.usage',
            {before, after: {enabled, group: group || null, events}});
        return {enabled, ops_group: group, ops_events: events};
    }

    /** Gửi tin thử vào nhóm đã lưu (gửi cả khi thiết lập đang tắt — để thử trước khi bật). Tính vào số tin của tháng. */
    async test_send(){
        const cfg = await zalo.config(this.db);
        if (!cfg.group) throw new KvError(CODES.VALIDATION, 'Chưa lưu chat.id nhóm Zalo');
        const {id, bot} = await this._provider();
        if (!bot) throw new KvError(CODES.VALIDATION, `Chưa có Service Provider ${id} (System → Service Providers)`);
        const who = (this.user && this.user.username) || 'quản trị';
        const r = await zalo.send(this.db, `[XECA Kho vận] Tin thử nhóm Zalo vận hành — ${who}, ${fmtTime(new Date())}`,
            {provider: bot, kind: 'test', force: true});
        if (r.error) throw new KvError(CODES.VALIDATION, r.error);
        if (r.mode === 'log') return {sent: 0, message: 'Provider đang ở mode=log — KHÔNG gửi Zalo. Đặt mode "bot" và mã bot trong Service Providers'};
        return {sent: r.sent, message: `Đã gửi ${r.sent} tin — mở nhóm Zalo để xem`};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'Dùng kv.zalo.usage.save');
    }
}

module.exports = withSchema(KvZaloUsage);
