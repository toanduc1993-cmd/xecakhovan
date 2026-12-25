const crypto = require('crypto');
const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const {hubsOfParty} = require('../lib/hubs');
const contact = require('../lib/contact');
const {findChats, pairStart, pairCheck} = require('../lib/telegram-chats');
const required = true;

/** Trường vận hành XECA nhập trên web (ingest không ghi đè). code/name/partner/address/lat/lng do Lilog gửi. */
const EDITABLE = ['station_name', 'station_lat', 'station_lng', 'radius_m', 'receiver_name', 'receiver_address',
    'receiver_id_no', 'receiver_phone', 'carrier_name', 'carrier_address', 'carrier_phone', 'route', 'active', 'telegram_chat'];

/**
 * kv.hub — kho trung chuyển của đối tác (Sao Nghệ, Văn Minh…) — ADR XK-0006, SPEC §2b.
 * Ingest tạo/cập nhật theo payload.hub (lib/hubs.js); vận hành bổ sung điểm bàn giao tại bến, bán kính geofence,
 * thông tin tờ khai gửi hàng.
 */
class KvHub extends Model {
    constructor(db){
        super('kv_hub', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            code: {datatype: 'VARCHAR(50)', required, unique: true, label: 'Mã kho (Lilog)'},
            name: {datatype: DATATYPES.STRING, required, label: 'Tên kho'},
            partner: {datatype: DATATYPES.SHORT_STRING, label: 'Đối tác'},
            address: {datatype: DATATYPES.STRING_LONG, label: 'Địa chỉ'},
            lat: {datatype: 'NUMERIC(10,7)', label: 'Vĩ độ kho'},
            lng: {datatype: 'NUMERIC(10,7)', label: 'Kinh độ kho'},
            station_name: {datatype: DATATYPES.STRING, label: 'Điểm bàn giao tại bến'},
            station_lat: {datatype: 'NUMERIC(10,7)', label: 'Vĩ độ điểm bàn giao'},
            station_lng: {datatype: 'NUMERIC(10,7)', label: 'Kinh độ điểm bàn giao'},
            radius_m: {datatype: DATATYPES.INTEGER, label: 'Bán kính geofence (m)'},
            receiver_name: {datatype: DATATYPES.STRING, label: 'Tờ khai — người nhận'},
            receiver_address: {datatype: DATATYPES.STRING_LONG, label: 'Tờ khai — địa chỉ người nhận'},
            receiver_id_no: {datatype: DATATYPES.SHORT_STRING, label: 'Tờ khai — số định danh / MST người nhận'},
            receiver_phone: {datatype: DATATYPES.SHORT_STRING, label: 'Tờ khai — SĐT người nhận'},
            carrier_name: {datatype: DATATYPES.STRING, label: 'Tờ khai — đơn vị vận tải'},
            carrier_address: {datatype: DATATYPES.STRING_LONG, label: 'Tờ khai — địa chỉ đơn vị vận tải'},
            carrier_phone: {datatype: DATATYPES.SHORT_STRING, label: 'Tờ khai — SĐT đơn vị vận tải'},
            route: {datatype: DATATYPES.STRING, label: 'Tờ khai — tuyến'},
            active: {datatype: DATATYPES.BOOLEAN, required, default: 'true', label: 'Hoạt động'},
            // Nhóm Telegram vận hành của đối tác (SPEC §6): tin về yêu cầu của kho này gửi thêm vào nhóm này.
            telegram_chat: {datatype: 'VARCHAR(50)', label: 'Nhóm Telegram (chat_id)'},
        }, db);
    }

    permissions(){
        return {read: auth.VIEW.id, write: auth.MANAGE.id, members: auth.MANAGE.id, set_members: auth.MANAGE.id,
            member_candidates: auth.MANAGE.id, telegram_chats: auth.MANAGE.id,
            telegram_pair_start: auth.MANAGE.id, telegram_pair_check: auth.MANAGE.id, for_me: auth.VIEW.id};
    }

    /** Kho trung chuyển người đang đăng nhập dùng được: kho được gán (SPEC §2c), không gán thì mọi kho đang hoạt động. */
    async for_me(){
        const mine = await hubsOfParty(this.pool, this.user && this.user.party_id);
        const rs = mine.length
            ? await this.pool.query('SELECT id, code, name, partner FROM kv_hub WHERE id = ANY($1::uuid[]) ORDER BY partner, name', [mine])
            : await this.pool.query('SELECT id, code, name, partner FROM kv_hub WHERE active ORDER BY partner, name');
        return rs.rows;
    }

    /** Người thuộc kho trung chuyển (SPEC §2c): [{party, name, username, mobile, is_driver}] — số / cờ tài xế: ycbs03.4. */
    async members(hub){
        const rs = await this.pool.query(
            `SELECT hu.party, p.name, p.mobile, string_agg(DISTINCT a.username, ', ') AS username,
                    EXISTS (SELECT 1 FROM tp_driver d WHERE d.id = hu.party) AS is_driver
             FROM kv_hub_user hu JOIN res_party p ON p.id = hu.party LEFT JOIN account a ON a.party_id = hu.party AND a.active
             WHERE hu.hub = $1 GROUP BY hu.party, p.name, p.mobile ORDER BY p.name`, [hub]);
        return rs.rows;
    }

    /** Tài khoản đang hoạt động để gán vào kho (tìm theo tên / username, tối đa 25). */
    async member_candidates(q){
        const like = `%${String(q || '').trim()}%`;
        const rs = await this.pool.query(
            `SELECT DISTINCT a.party_id AS party, p.name, a.username FROM account a JOIN res_party p ON p.id = a.party_id
             WHERE a.active AND (p.name ILIKE $1 OR a.username ILIKE $1) ORDER BY p.name LIMIT 25`, [like]);
        return rs.rows;
    }

    /**
     * Đặt lại danh sách người thuộc kho [hub] = [parties] — thêm thiếu, bỏ thừa, trong một transaction.
     * Đổi phạm vi dữ liệu của người dùng ⇒ ghi audit log (sys.log): ai, trước, sau.
     */
    async set_members(hub, parties){
        if (!Array.isArray(parties) || parties.some(p => !Number.isInteger(Number(p)))){
            throw new KvError(CODES.VALIDATION, 'Danh sách người dùng không hợp lệ');
        }
        const want = [...new Set(parties.map(Number))];
        const client = await this.pool.connect();
        let before;
        try {
            await client.query('BEGIN');
            const h = await client.query('SELECT id FROM kv_hub WHERE id = $1 FOR UPDATE', [hub]);
            if (h.rowCount === 0) throw new KvError(CODES.NOT_FOUND);
            before = (await client.query('SELECT party FROM kv_hub_user WHERE hub = $1 ORDER BY party', [hub])).rows.map(r => r.party);
            await client.query('DELETE FROM kv_hub_user WHERE hub = $1 AND NOT (party = ANY($2::int[]))', [hub, want]);
            for (const party of want){
                await client.query(
                    `INSERT INTO kv_hub_user (id, hub, party, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())
                     ON CONFLICT (hub, party) DO NOTHING`, [crypto.randomUUID(), hub, party]);
            }
            await client.query('COMMIT');
        } catch (e){
            await client.query('ROLLBACK');
            throw e;
        } finally {
            client.release();
        }
        // Không truyền objectid: sys_log.objectid là INTEGER, id kho là UUID (lỗi "Object ID NaN không phải là số") — id nằm trong info.
        await this.db.log(this.user && this.user.username, 'Đổi người thuộc kho trung chuyển', 'kv.hub.members',
            {hub, before, after: want.sort((a, b) => a - b)});
        return this.members(hub);
    }

    /** Nhóm Telegram bot đã nhận update trong 24 giờ qua — chọn chat_id (SPEC §6.6). Chỉ đọc. */
    async telegram_chats(){
        return findChats(this.db);
    }

    /** Ghép nhóm: tạo mã, người dùng dán "/pair@bot <mã>" vào nhóm (SPEC §6.6). */
    async telegram_pair_start(hub){
        return pairStart(this.db, hub, this.user);
    }

    /** Màn hình hỏi lại mỗi 3 giây: khớp thì gán telegram_chat cho kho. */
    async telegram_pair_check(hub, code){
        return pairCheck(this.db, hub, code, this.user);
    }

    /** Sửa trường vận hành của hub có sẵn; tạo tay (trước khi Lilog gửi) cần code + name. */
    async write(data, options){
        const d = {};
        for (const k of EDITABLE) if (data[k] !== undefined) d[k] = data[k] === '' ? null : data[k];
        for (const k of ['station_lat', 'station_lng']){
            if (d[k] != null && !Number.isFinite(Number(d[k]))) throw new KvError(CODES.VALIDATION, `${k} không hợp lệ`);
        }
        if (d.radius_m != null && !(Number(d.radius_m) > 0)) throw new KvError(CODES.VALIDATION, 'Bán kính phải > 0');
        if (d.telegram_chat != null && !/^-?\d{5,20}$/.test(String(d.telegram_chat).trim())){
            throw new KvError(CODES.VALIDATION, 'Nhóm Telegram phải là chat_id dạng số (nhóm thường bắt đầu bằng -100…)');
        }
        if (d.telegram_chat != null) d.telegram_chat = String(d.telegram_chat).trim();
        const problems = await hubFieldProblems(this.pool, d);
        if (problems.length) throw new KvError(CODES.VALIDATION, problems);
        if (data.id){
            d.id = data.id;
        } else {
            if (!data.code || !data.name) throw new KvError(CODES.VALIDATION, 'Hub mới cần mã kho (trùng mã kho Lilog) và tên');
            Object.assign(d, {id: crypto.randomUUID(), code: String(data.code).trim(), name: data.name, partner: data.partner || null});
        }
        return super.write(d, options);
    }
}

/**
 * Thông tin tờ khai của kho trung chuyển (YCBS-03 gói A, quyết định 6): ô có nhập thì không được là giá trị giữ chỗ
 * (xeca-khovan.print.invalid_values); số điện thoại đúng định dạng. Ô để trống vẫn lưu được (tờ khai tự báo thiếu khi cấp số).
 */
const HUB_TEXT_FIELDS = {receiver_name: 'Tờ khai — người nhận', receiver_address: 'Tờ khai — địa chỉ người nhận',
    receiver_id_no: 'Tờ khai — số định danh / MST người nhận', receiver_phone: 'Tờ khai — số điện thoại người nhận',
    carrier_name: 'Tờ khai — đơn vị vận tải', carrier_address: 'Tờ khai — địa chỉ đơn vị vận tải',
    carrier_phone: 'Tờ khai — số điện thoại đơn vị vận tải'};
async function hubFieldProblems(pool, d){
    const keys = Object.keys(HUB_TEXT_FIELDS).filter(k => d[k] != null && String(d[k]).trim() !== '');
    if (!keys.length) return [];
    const invalid = await contact.loadInvalid(pool);
    const fix = 'sửa rồi lưu lại';
    return keys.map(k => contact.fieldProblem(HUB_TEXT_FIELDS[k], d[k], invalid, {phone: /_phone$/.test(k), fix})).filter(Boolean);
}

KvHub.EDITABLE = EDITABLE;
KvHub.hubFieldProblems = hubFieldProblems;
module.exports = withSchema(KvHub);
