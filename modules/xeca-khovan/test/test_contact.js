const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const contact = require('../lib/contact');
const px = require('../lib/px');
const tokhai = require('../lib/tokhai');
const print = require('../lib/print');
const notifier = require('../lib/notifier');
const {assertValid} = require('../lib/validators');
const KvHub = require('../models/kv.hub');

const silent = {info(){}, warn(){}, error(){}, debug(){}};
const LINES = [{product_code: 'SP01', product_name: 'Dầu ăn', unit: 'chai', qty: 25, weight: 26.25, unit_price: 45000, pack_size: 12,
    expired_date: '2027-05-01'}];

describe('Số điện thoại (YCBS-03 gói A, quyết định 3)', () => {
    it('should normalize spaces, dots, dashes and +84 / 84 before checking', () => {
        assert.equal(contact.normalizePhone(' +84 912.345-678 '), '0912345678');
        assert.equal(contact.normalizePhone('84912345678'), '0912345678');
        assert.equal(contact.normalizePhone('0238 3844 567'), '02383844567');
        assert.equal(contact.phoneProblem('+84 912.345-678'), null);
        assert.equal(contact.phoneProblem('0238 3844 567'), null);
    });

    it('should reject letters, fewer than 9 / more than 11 digits and one repeated digit', () => {
        assert.equal(contact.phoneProblem('09123abc78'), 'chỉ gồm chữ số');
        assert.equal(contact.phoneProblem('09123456'), 'cần 9–11 chữ số');
        assert.equal(contact.phoneProblem('091234567890'), 'cần 9–11 chữ số');
        assert.equal(contact.phoneProblem('0000000000'), 'không được lặp một chữ số');
        assert.equal(contact.phoneProblem('1111111111'), 'không được lặp một chữ số');
        assert.equal(contact.phoneProblem('091234567'), null, '9 chữ số');
    });
});

describe('Tách người nhận (quyết định 5)', () => {
    it('should prefer contact_name / contact_phone (gói 2.0.0)', () => {
        assert.deepEqual(contact.splitContact({contact_name: 'Nguyễn Thị Lan', contact_phone: '0911222333', contact: 'x · y'}),
            {name: 'Nguyễn Thị Lan', phone: '0911222333'});
    });
    it('should split " · " first (gói 1.0.0)', () => {
        assert.deepEqual(contact.splitContact({contact: 'Nguyễn Thị Lan · 0911 222 333'}), {name: 'Nguyễn Thị Lan', phone: '0911 222 333'});
        assert.deepEqual(contact.splitContact({contact: '4749_Tuan · 0000000000'}), {name: '4749_Tuan', phone: '0000000000'});
    });
    it('should take a trailing valid phone number when there is no " · "', () => {
        assert.deepEqual(contact.splitContact({contact: 'Chị Lan 0911222333'}), {name: 'Chị Lan', phone: '0911222333'});
        assert.deepEqual(contact.splitContact({contact: 'Anh Tuấn - +84 912 345 678'}), {name: 'Anh Tuấn', phone: '+84 912 345 678'});
    });
    it('should treat the phone as missing when no valid trailing number is found', () => {
        assert.deepEqual(contact.splitContact({contact: 'Chị Lan'}), {name: 'Chị Lan', phone: ''});
        assert.deepEqual(contact.splitContact({contact: 'Kho 12'}), {name: 'Kho 12', phone: ''});
        assert.deepEqual(contact.splitContact({contact: 'Chị Lan 0000000000'}), {name: 'Chị Lan 0000000000', phone: ''});
        assert.deepEqual(contact.splitContact({}), {name: '', phone: ''});
    });
    it('should always give the app contact, contact_name, contact_phone without changing stored data', () => {
        const stored = {name: 'BĐ', contact_name: 'Lan', contact_phone: '0911222333'};
        assert.deepEqual(contact.withContact(stored), Object.assign({}, stored, {contact: 'Lan · 0911222333'}));
        assert.equal(stored.contact, undefined);
        assert.equal(contact.withContact({name: 'BĐ', contact: 'Chị Lan 0911222333'}).contact_phone, '0911222333');
        assert.deepEqual(contact.withContact({name: 'BĐ'}), {name: 'BĐ'});
    });
});

describe('Chặn dữ liệu giữ chỗ khi in phiếu xuất kho (YCBS-03 §2.2 mục 3, tiêu chí 3)', () => {
    // Dữ liệu gốc phiếu OUT.2611.3944: địa chỉ "Không có", số điện thoại "0000000000".
    const ORIGINAL = {source_inv_code: 'OUT.2611.3944',
        drop_point: {name: 'Bưu điện Hưng Nguyên', address: 'Không có', contact: '4749_Tuan · 0000000000'}};

    it('should refuse to print OUT.2611.3944 as it was, naming exactly the two bad fields and their values', () => {
        assert.deepEqual(px.missingFields(ORIGINAL, LINES), [
            'Địa chỉ bưu điện không hợp lệ: "Không có" — báo Vận hành BTCOM sửa điểm giao trên Lilog',
            'Số điện thoại người nhận không hợp lệ: "0000000000" (không được lặp một chữ số) — báo Vận hành BTCOM sửa điểm giao trên Lilog',
        ]);
    });

    it('should accept it after the drop point is fixed (both new and old contact shapes)', () => {
        const fixed = {source_inv_code: 'OUT.2611.3944', drop_point: {name: 'Bưu điện Hưng Nguyên', address: 'Khối 10, TT Hưng Nguyên',
            contact_name: 'Nguyễn Anh Tuấn', contact_phone: '0912 476 049'}};
        assert.deepEqual(px.missingFields(fixed, LINES), []);
        assert.deepEqual(px.missingFields({source_inv_code: 'X', drop_point: {name: 'BĐ', address: 'Vinh', contact: 'Tuấn · 0912476049'}}, LINES), []);
    });

    it('should treat every placeholder of the list as empty, case-insensitive and trimmed', () => {
        for (const v of ['Không có', 'không CÓ', ' N/A ', 'n/a', '-', '.', '0', 'Không']){
            const e = px.missingFields({source_inv_code: 'X', drop_point: {name: v, address: 'Vinh', contact: 'Lan · 0912476049'}}, LINES);
            assert.deepEqual(e, [`Tên bưu điện không hợp lệ: "${v.trim()}" — báo Vận hành BTCOM sửa điểm giao trên Lilog`], v);
        }
        assert.deepEqual(px.missingFields({source_inv_code: 'X', drop_point: {name: 'BĐ', address: '', contact: ''}}, LINES), [
            'Thiếu Địa chỉ bưu điện — báo Vận hành BTCOM sửa điểm giao trên Lilog',
            'Thiếu Họ tên người nhận — báo Vận hành BTCOM sửa điểm giao trên Lilog',
            'Thiếu Số điện thoại người nhận — báo Vận hành BTCOM sửa điểm giao trên Lilog',
        ]);
    });

    it('should also check the first segment of the address (before the first comma) — "Không có, xã, huyện, tỉnh"', () => {
        const e = px.missingFields({source_inv_code: 'X', drop_point: {name: 'BĐ Hưng Nguyên',
            address: 'Không có, Hưng Bình, Vinh, Nghệ An', contact: 'Lan · 0912476049'}}, LINES);
        assert.deepEqual(e, ['Địa chỉ bưu điện không hợp lệ: "Không có, Hưng Bình, Vinh, Nghệ An" (đoạn đầu "Không có") — báo Vận hành BTCOM sửa điểm giao trên Lilog']);
        for (const a of [' n/a , Vinh', '-, Vinh', ', Hưng Bình, Vinh']){
            assert.equal(contact.dropProblems({name: 'BĐ', address: a, contact: 'Lan · 0912476049'}).length, 1, a);
        }
        // Đoạn đầu có nội dung thật, hoặc không có dấu phẩy: không báo lỗi.
        for (const a of ['Khối 10, TT Hưng Nguyên', 'Số 0 đường Lê Lợi, Vinh', 'Vinh']){
            assert.deepEqual(contact.dropProblems({name: 'BĐ', address: a, contact: 'Lan · 0912476049'}), [], a);
        }
        // Theo danh sách thiết lập.
        assert.equal(contact.dropProblems({name: 'BĐ', address: 'Chưa rõ, Vinh', contact: 'Lan · 0912476049'}, ['Chưa rõ']).length, 1);
    });

    it('should read the placeholder list from the setting (| separated); "-" or empty means the default list', async () => {
        assert.deepEqual(contact.parseInvalid('Không có|N/A| Chưa rõ |'), ['Không có', 'N/A', 'Chưa rõ']);
        assert.deepEqual(contact.parseInvalid('-'), contact.DEFAULT_INVALID);
        assert.deepEqual(contact.parseInvalid(''), contact.DEFAULT_INVALID);
        const pool = {query: async (sql, p) => (p[0] === contact.SETTING_INVALID ? {rowCount: 1, rows: [{_value: 'Chưa rõ'}]} : {rowCount: 0, rows: []})};
        const invalid = await contact.loadInvalid(pool);
        assert.deepEqual(invalid, ['Chưa rõ']);
        const e = px.missingFields({source_inv_code: 'X', drop_point: {name: 'chưa rõ', address: 'Không có', contact: 'Lan · 0912476049'}}, LINES, {invalid});
        assert.deepEqual(e, ['Tên bưu điện không hợp lệ: "chưa rõ" — báo Vận hành BTCOM sửa điểm giao trên Lilog'], 'chỉ theo danh sách thiết lập');
    });

    it('should print the normalized phone on the PX', () => {
        const d = px.buildPx({req: {code: 'K', source_inv_code: 'O', drop_point: {name: 'BĐ', contact_name: 'Lan', contact_phone: '+84 911.222-333'}},
            lines: LINES, hub: {}, at: new Date('2026-12-01T01:00:00Z'), set: {i: 1, n: 1}});
        assert.deepEqual([d.receiver_name, d.receiver_phone], ['Lan', '0911222333']);
    });

    it('should format quantities and weights the Vietnamese way without a thousands dot', () => {
        assert.deepEqual([26.25, 25, 1200, 0.1235, 3.5, 1234.5].map(px.vnNum), ['26,25', '25', '1200', '0,124', '3,5', '1234,5']);
    });
});

describe('Dữ liệu trao đổi: nhận cả kiểu cũ và kiểu mới (nguyên tắc tương thích)', () => {
    const env = drop => ({event_type: 'transport_request.created', event_id: '5b1f0c7e-8d8e-4a53-9c1e-2f6a3b9d0a11',
        timestamp: '2026-12-01T08:00:00+07:00', source: 'lilog-btcom', version: 'v1',
        payload: {source_id: 1, leg: 2, owner_code: 'BTCOM', requested_date: '2026-12-02', pickup: {name: 'Kho SN'}, drop_point: drop,
            lines: [{source_line_id: 1, product_code: 'SP01', product_name: 'Gạo', qty: 10, weight: 250}]}});

    it('should accept the old single contact and the new contact_name / contact_phone (and both together)', () => {
        assert.doesNotThrow(() => assertValid('ingest', env({name: 'BĐ', contact: 'Lan · 0911222333'})));
        assert.doesNotThrow(() => assertValid('ingest', env({name: 'BĐ', contact_name: 'Lan', contact_phone: '0911222333'})));
        assert.doesNotThrow(() => assertValid('ingest', env({name: 'BĐ', contact: 'Lan · 0911222333', contact_name: 'Lan', contact_phone: '0911222333'})));
        assert.throws(() => assertValid('ingest', env({name: 'BĐ', receiver: 'x'})), /VALIDATION/);
    });
});

describe('Kho trung chuyển và tờ khai (quyết định 6)', () => {
    const pool = {query: async () => ({rowCount: 0, rows: []})};

    it('should refuse to save hub tờ khai fields holding a placeholder or a bad phone; empty fields are allowed', async () => {
        assert.deepEqual(await KvHub.hubFieldProblems(pool, {receiver_name: 'Công ty Sao Nghệ', receiver_phone: '0912 345 678', carrier_phone: null}), []);
        assert.deepEqual(await KvHub.hubFieldProblems(pool, {receiver_address: 'Không có', receiver_phone: '0000000000', carrier_name: ''}), [
            'Tờ khai — địa chỉ người nhận không hợp lệ: "Không có" — sửa rồi lưu lại',
            'Tờ khai — số điện thoại người nhận không hợp lệ: "0000000000" (không được lặp một chữ số) — sửa rồi lưu lại',
        ]);
    });

    it('should only WARN (not block) on tờ khai placeholders', () => {
        const parties = {sender: {name: 'BTCOM', address: 'Hà Nội', id_no: '0101234567', phone: '0241234567'},
            receiver: {name: 'Sao Nghệ', address: 'N/A', id_no: '2901234567', phone: '0000000000'}, carrier: {name: 'Nhà xe', phone: '091'}};
        assert.deepEqual(tokhai.missingFields(parties), [], 'không thiếu ô nào: vẫn cấp được số');
        assert.deepEqual(tokhai.placeholderWarnings(parties, contact.DEFAULT_INVALID), [
            'Người nhận: địa chỉ "N/A" là giá trị giữ chỗ',
            'Người nhận: điện thoại "0000000000" sai định dạng (không được lặp một chữ số)',
            'Đơn vị vận tải: điện thoại "091" sai định dạng (cần 9–11 chữ số)',
        ]);
    });
});

describe('Kiểm phông trước khi in, cảnh báo Quản trị (YCBS-03 §2.2 mục 2, quyết định 2)', () => {
    const FULL = 'Tinos:style=Bold Italic\nTinos:style=Bold\nTinos:style=Italic\nTinos:style=Regular\n';

    it('should read the four Tinos styles from fc-list', () => {
        assert.deepEqual(print.missingFontStyles(() => FULL), []);
        assert.deepEqual(print.missingFontStyles(() => 'Tinos:style=Regular\n'), ['Bold', 'Italic', 'Bold Italic']);
        assert.deepEqual(print.missingFontStyles(() => { throw new Error('ENOENT'); }), print.FONT_STYLES, 'không có fc-list');
    });

    function alertDb(){
        const written = [];
        return {written, app: {logger: silent}, hasModel: () => false, pool: {query: async (sql, p) => {
            if (sql.includes('FROM account a JOIN account_role')) return {rows: [{id: 7}, {id: 9}]};
            if (sql.startsWith('SELECT _value FROM res_setting')) return {rowCount: 1, rows: [{_value: '-1001234'}]};
            if (sql.startsWith('INSERT INTO sys_notification')) { written.push(p); return {rows: []}; }
            return {rows: []};
        }}};
    }

    it('should not print when Tinos is missing: PRINT_FONT_MISSING, web bell for kv_manage + XECA Telegram, once an hour', async () => {
        const db = alertDb();
        const sent = [];
        const provider = {send: async m => sent.push(m)};
        // Tiêm provider Telegram qua notifier.alertAdmins (print gọi không có provider -> getProvider; ở đây gọi trực tiếp).
        const r1 = await notifier.alertAdmins(db, {key: 'test_font_' + Date.now(), text: 'Máy chủ thiếu phông chữ in chứng từ'}, {provider});
        assert.deepEqual(r1, {web: 2, telegram: 1});
        assert.deepEqual(db.written.map(p => p[1]), [7, 9]);
        assert.match(db.written[0][0], /^\[XECA\] Máy chủ thiếu phông chữ in chứng từ/);
        assert.equal(sent[0].channel_id, '-1001234');
        const key = 'test_font_same';
        await notifier.alertAdmins(alertDb(), {key, text: 'x'}, {provider});
        assert.deepEqual(await notifier.alertAdmins(alertDb(), {key, text: 'x'}, {provider}), {skipped: 'rate_limited'}, 'lần 2 trong giờ');
        await assert.rejects(print.assertFonts(alertDb(), {exec: () => 'Tinos:style=Regular\n'}),
            e => e.code === 'PRINT_FONT_MISSING' && e.details[0] === 'Máy chủ thiếu phông chữ in chứng từ');
        await assert.doesNotReject(print.assertFonts(alertDb(), {exec: () => FULL}));
    });

    it('should share the hourly limit across servers through Redis', async () => {
        const store = new Map();
        const redis = {set: async (k, v, px, ms, nx) => (store.has(k) ? null : (store.set(k, v), 'OK'))};
        assert.equal(await notifier.claimAlert({redis}, 'k1'), true);
        assert.equal(await notifier.claimAlert({redis}, 'k1'), false);
    });
});
