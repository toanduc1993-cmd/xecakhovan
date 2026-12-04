const {Model, DATATYPES} = require('template-core').models;
const crypto = require('crypto');
const auth = require('../auth');
const inv = require('../lib/hub-inventory');
const {hubsOfParty} = require('../lib/hubs');
const {KvError, CODES} = require('../lib/errors');
const {withSchema} = require('../lib/schema');

/**
 * kv.stock.report — phiếu "Báo lệch tồn" và các hàm màn "Tồn kho trung chuyển" (YCBS-03 đợt 3, Gói F; lib/hub-inventory.js).
 * Lilog là sổ tồn: XECA chỉ đọc, lập phiếu báo lệch gửi Vận hành XECA và Vận hành BTCOM qua Telegram, KHÔNG sửa số trên Lilog.
 * Phạm vi như yêu cầu (lib/access.js): người thuộc kho trung chuyển chỉ kho của mình; không thuộc kho nào mà có quyền xem tất cả thì mọi kho.
 * Mọi hàm từ chối khi tắt xeca-khovan.hub_inventory.enabled.
 */
class KvStockReport extends Model {
    constructor(db){
        super('kv_stock_report', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            code: {datatype: DATATYPES.SHORT_STRING, label: 'Số phiếu'},
            hub: {datatype: 'UUID', label: 'Kho trung chuyển', relationship: {model: 'kv.hub', ondelete: 'SET NULL'}},
            lines: {datatype: DATATYPES.JSONB, label: 'Dòng lệch'},
            note: {datatype: DATATYPES.STRING, label: 'Ghi chú'},
            created_by: {datatype: DATATYPES.SHORT_STRING, label: 'Người báo'},
            telegram: {datatype: DATATYPES.JSONB, label: 'Kết quả gửi Telegram'},
        }, db);
    }

    permissions(){
        return {read: auth.VIEW.id, hubs: auth.VIEW.id, stock: auth.VIEW.id, journal: auth.VIEW.id, nxt: auth.VIEW.id, reports: auth.VIEW.id,
            report_diff: auth.VIEW.id};
    }

    async _hubs(){
        if (!(await inv.isOn(this.pool))) throw new KvError(CODES.VALIDATION, 'Chưa bật màn Tồn kho trung chuyển (xeca-khovan.hub_inventory.enabled)');
        const u = this.user || {};
        const partyHubs = await hubsOfParty(this.pool, u.party_id);
        const can = perm => this.db.app.auth.user_can(u, perm);
        return inv.visibleHubs(this.pool, {allHubs: !partyHubs.length && can(auth.VIEW_ALL.id), partyHubs});
    }

    async _hub(hubId){
        const h = (await this._hubs()).find(x => x.id === hubId);
        if (!h) throw new KvError(CODES.NOT_FOUND);
        return h;
    }

    /** Kho người dùng được xem. */
    async hubs(){
        return this._hubs();
    }

    /** Tồn hiện tại (mặt hàng, lô, hạn dùng, số lượng, số kiện quy đổi), thời điểm lấy số; refresh = bỏ bộ nhớ đệm 5 phút. */
    async stock(hubId, refresh){
        const h = await this._hub(hubId);
        return inv.stockView(this.db, h.id, {refresh: !!refresh});
    }

    /** Nhật ký nhập xuất (≤ 31 ngày), mỗi dòng gắn yêu cầu XECA. */
    async journal(hubId, from, to){
        const h = await this._hub(hubId);
        return {hub: h, from, to, lines: await inv.journal(this.db, h, from, to)};
    }

    /** Báo cáo nhập – xuất – tồn theo kỳ (≤ 31 ngày). */
    async nxt(hubId, from, to){
        return inv.nxt(this.db, await this._hub(hubId), from, to);
    }

    /** Các phiếu "Báo lệch tồn" của kho (mới nhất trước). */
    async reports(hubId){
        const h = await this._hub(hubId);
        return (await this.pool.query('SELECT * FROM kv_stock_report WHERE hub = $1 ORDER BY created_at DESC LIMIT 50', [h.id])).rows;
    }

    /**
     * Đối chiếu tồn: số kiểm đếm thực tế -> so với số Lilog (tra mới) -> lập phiếu "Báo lệch tồn" (chỉ các dòng lệch), gửi Telegram nhóm XECA,
     * nhóm kho trung chuyển và nhóm BTCOM. Không sửa Lilog.
     * @param {Array<{product_code, lot, expired_date, counted}>} counts
     */
    async report_diff(hubId, counts, note){
        const h = await this._hub(hubId);
        const cur = await inv.stockView(this.db, h.id, {refresh: true});
        const lines = inv.compare(cur.lines, counts);
        if (!lines.length) return {matched: true, lines: []};
        const day = inv.vnToday().slice(2).replace(/-/g, '');
        const n = Number((await this.pool.query("SELECT count(*)::int AS n FROM kv_stock_report WHERE code LIKE $1", [`BLT-${day}-%`])).rows[0].n) + 1;
        const rep = {id: crypto.randomUUID(), code: `BLT-${day}-${String(n).padStart(3, '0')}`, hub: h.id, lines, note: String(note || '').trim().slice(0, 250) || null,
            created_by: (this.user && this.user.username) || ''};
        await this.pool.query(`INSERT INTO kv_stock_report (id, code, hub, lines, note, created_by, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())`, [rep.id, rep.code, rep.hub, JSON.stringify(lines), rep.note, rep.created_by]);
        const sent = await this._telegram(h, inv.reportText(rep, h)).catch(e => ({error: e.message}));
        await this.pool.query('UPDATE kv_stock_report SET telegram = $2 WHERE id = $1', [rep.id, JSON.stringify(sent)]);
        return Object.assign(rep, {telegram: sent});
    }

    async _telegram(hub, text){
        const notifier = require('../lib/notifier');
        const {getProvider, SETTING} = require('../lib/providers');
        const setting = async id => ((await this.pool.query('SELECT _value FROM res_setting WHERE id = $1', [id])).rows[0] || {})._value;
        const hubChat = (await this.pool.query('SELECT telegram_chat FROM kv_hub WHERE id = $1', [hub.id])).rows[0];
        const owners = await this.pool.query('SELECT telegram_chat FROM kv_owner').then(r => r.rows.map(x => x.telegram_chat)).catch(() => []);
        const chats = notifier.telegramChats(await setting('xeca-khovan.telegram.ops_group'), hubChat && hubChat.telegram_chat, ...owners);
        const tg = chats.length ? await getProvider(this.db, SETTING.TELEGRAM) : null;
        if (!tg) return {skipped: true, chats: chats.length};
        const out = {sent: 0, failed: 0};
        for (const chat of chats){
            try {
                await tg.send({channel_id: chat, message: notifier.escapeMarkdown(text)});
                out.sent += 1;
            } catch (e){
                out.failed += 1;
            }
        }
        return out;
    }
}

module.exports = withSchema(KvStockReport);
