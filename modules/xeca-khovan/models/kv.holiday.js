const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const calendar = require('../lib/calendar');
const required = true;

/** kv.holiday — ngày lễ (YCBS-01 §9.2): ngày không tính giờ làm việc. Quản trị nhập theo năm; ghi audit log. */
class KvHoliday extends Model {
    constructor(db){
        super('kv_holiday', {
            day: {pk: true, datatype: DATATYPES.DATE, label: 'Ngày'},
            name: {datatype: DATATYPES.STRING, required, label: 'Tên ngày lễ'},
        }, db);
    }

    permissions(){
        return {read: true, list: true, set_year: auth.CALENDAR.id};
    }

    async list(year){
        const y = Number(year) || new Date().getFullYear();
        const rows = (await this.pool.query(
            "SELECT to_char(day, 'YYYY-MM-DD') AS day, name FROM kv_holiday WHERE EXTRACT(YEAR FROM day) = $1 ORDER BY day", [y])).rows;
        return rows;
    }

    /** Thay toàn bộ ngày lễ của một năm: [{day: 'YYYY-MM-DD', name}]. */
    async set_year(year, days){
        const y = Number(year);
        if (!(y >= 2020 && y <= 2100)) throw new KvError(CODES.VALIDATION, 'Năm không hợp lệ');
        const list = Array.isArray(days) ? days : [];
        for (const d of list){
            if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d.day || '')) || Number(String(d.day).slice(0, 4)) !== y){
                throw new KvError(CODES.VALIDATION, `Ngày ${d.day} không thuộc năm ${y}`);
            }
            if (!String(d.name || '').trim()) throw new KvError(CODES.VALIDATION, `Ngày ${d.day} thiếu tên`);
        }
        const before = await this.list(y);
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            await client.query('DELETE FROM kv_holiday WHERE EXTRACT(YEAR FROM day) = $1', [y]);
            for (const d of list){
                await client.query('INSERT INTO kv_holiday (day, name, created_at, updated_at) VALUES ($1, $2, NOW(), NOW())',
                    [d.day, String(d.name).trim()]);
            }
            await client.query('COMMIT');
        } catch (e){
            await client.query('ROLLBACK').catch(() => {});
            throw e;
        } finally {
            client.release();
        }
        calendar.invalidate();
        await this.db.log(this.user && this.user.username, 'Sửa ngày lễ', 'kv.holiday', {year: y, before, after: list});
        return this.list(y);
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'Dùng kv.holiday.set_year');
    }
}

module.exports = withSchema(KvHoliday);
