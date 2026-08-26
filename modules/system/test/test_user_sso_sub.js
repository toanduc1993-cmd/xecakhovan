/**
 * Reproduce bug: tạo mới user trên web quản trị chết với 'Trường "SSO Subject" là bắt buộc'.
 *
 * Nguyên nhân: sso_sub khai `required: true` (đúng — cột NOT NULL), nhưng validate() của
 * core coi required là "client phải gửi giá trị lên", trong khi User.write() lại CỐ TÌNH
 * `delete args.sso_sub` để không ai gán/đổi được sub. Hai quy tắc đúng riêng lẻ, gặp nhau
 * thì không tài khoản nào tạo được. Lời giải: cờ `computed` — giá trị do DEFAULT
 * gen_random_uuid() của Postgres sinh, không đến từ args.
 *
 * Hai vế phải cùng đứng, nên test cả hai: bỏ được bước kiểm bắt buộc (vế sửa lỗi) VÀ cột
 * vẫn NOT NULL UNIQUE DEFAULT trong DDL (vế an toàn — nếu không thì "sửa" chỉ là bỏ ràng buộc).
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const User = require('../models/user');
const { Model } = require('../../../core/db/models/base');

/** db giả đủ để dựng model — không chạm Postgres. */
function fakeDb(queries = []) {
    const noop = () => {};
    const app = { logger: { info: noop, debug: noop, error: noop, warn: noop }, auth: {}, getContext: () => null };
    const party = Object.create(Model.prototype);
    party.tableName = 'res_party';
    party.columns = ['id', 'name', 'mobile'];
    party.fields = { id: {}, name: {}, mobile: {} };
    return {
        pool: { query: async (q) => { queries.push(typeof q === 'string' ? q : q.text); return { rows: [], rowCount: 0 }; } },
        app,
        // Model ném khi tra model chưa đăng ký (account_role tham chiếu 'role') — Model
        // constructor bắt lỗi đó và bỏ qua quan hệ. Trả undefined thì nó nổ ở .columns.
        getModel: (name) => {
            if (name === 'res.party') { return party }
            throw new Error(`model ${name} chưa đăng ký`);
        },
    };
}

/** Bộ dữ liệu tối thiểu mà form tạo user gửi lên, SAU khi write() đã bổ sung phần của nó. */
function newUserPayload() {
    return {
        name: 'Nguyễn Văn A',
        username: 'nva',
        password: 'hash-da-bam',
        email: 'nva@example.com',
        active: true,
        admin: false,
        is_external: false,
        account_type: 'system',
        party_id: 1,
    };
}

describe('User.sso_sub — tạo mới tài khoản', () => {
    it('should tạo được user khi không gửi sso_sub — giá trị do DB sinh', () => {
        const user = new User(fakeDb());
        assert.doesNotThrow(() => user.validate(newUserPayload(), true));
    });

    it('should không kèm sso_sub vào INSERT — để DEFAULT gen_random_uuid() chạy', () => {
        const user = new User(fakeDb());
        const data = newUserPayload();
        user.validate(data, true);
        assert.ok(!('sso_sub' in data), 'validate không được tự điền sso_sub');
    });

    it('should vẫn bắt buộc các trường người dùng thật sự phải nhập', () => {
        // Chốt chặn: cờ computed chỉ tha đúng sso_sub, không nới lỏng cả validate().
        const user = new User(fakeDb());
        const data = newUserPayload();
        delete data.username;
        assert.throws(() => user.validate(data, true), /Tên đăng nhập/);
    });

    it('should giữ cột NOT NULL UNIQUE DEFAULT gen_random_uuid() trong DDL', async () => {
        const queries = [];
        const user = new User(fakeDb(queries));
        await user._create_table();
        const ddl = queries.find(q => q.includes('CREATE TABLE'));
        assert.match(ddl, /sso_sub UUID UNIQUE NOT NULL DEFAULT gen_random_uuid\(\)/);
    });

    it('should chặn ghi sso_sub qua /model/write — sub bất biến, không mạo danh được', () => {
        assert.match(User.prototype.write.toString(), /delete args\.sso_sub/);
    });
});
