const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const User = require('../../system/models/user');
const { ACCOUNT_TYPE } = require('../../system/models/user');
const home = require('../../system/home');
const BtMemberAdmin = require('../models/bt.member.admin');
const BtMember = require('../models/bt.member');
const mctx = require('../lib/member_context');

/**
 * Ranh giới account_type — credential vẫn nằm CHUNG ở bảng `account`, phân tách bằng nhãn:
 * 'member' (App BTNET Member) không được vào web quản trị, 'system' (nhân sự) không đọc được
 * dữ liệu member. Test cả HAI CHIỀU + tính bất biến của nhãn.
 * Fake db in-memory, gọi method trên prototype — không phụ thuộc Postgres (như test_member_isolation).
 */

function match(row, domain) {
    return (domain || []).every(([f, op, v]) => op !== '=' || row[f] === v || Number(row[f]) === Number(v));
}
function recModel(seed = []) {
    const rows = seed.map((r) => ({ ...r }));
    const writes = [];
    return {
        rows,
        writes,
        async first(dom) { return rows.find((r) => match(r, dom)) || null; },
        async findById(id) { return rows.find((r) => Number(r.id) === Number(id)) || null; },
        async search(dom) { return rows.filter((r) => match(r, dom)); },
        async write(a) {
            writes.push(a);
            if (a.id) {
                const idx = rows.findIndex((r) => Number(r.id) === Number(a.id));
                if (idx >= 0) Object.assign(rows[idx], a);
                return { id: a.id };
            }
            const id = rows.length + 1;
            rows.push({ ...a, id });
            return { id };
        },
    };
}

// ---- Chiều 1: member KHÔNG vào được web quản trị ----

/** Fake req/res tối thiểu cho ctrl.processLogin (passport đã xác thực xong, trả `user`). */
function loginHarness(user) {
    const calls = { logIn: 0, json: null, redirect: null };
    const req = {
        query: { noredirect: 'true' },
        session: {},
        _url: (name) => '/system/' + name,
        logIn(u, cb) { calls.logIn++; cb(null); },
    };
    const res = {
        json(body) { calls.json = body; },
        redirect(url) { calls.redirect = url; },
    };
    // Thay passport.authenticate bằng callback trực tiếp: test nhánh SAU xác thực.
    const passport = require('passport');
    const original = passport.authenticate;
    passport.authenticate = (strategy, cb) => (rq, rs) => cb(null, user, {});
    try {
        home.processLogin(req, res, () => {});
    } finally {
        passport.authenticate = original;
    }
    return calls;
}

describe('account_type · chặn member ở web quản trị', () => {
    it('member đăng nhập web → từ chối, KHÔNG tạo session', () => {
        const calls = loginHarness({ id: 10, username: '0900000001', account_type: ACCOUNT_TYPE.MEMBER });
        assert.equal(calls.logIn, 0, 'không được req.logIn cho tài khoản member');
        assert.match(calls.json.message, /ứng dụng BTNET Member/i);
        assert.equal(calls.json.ok, false);
    });

    it('user hệ thống đăng nhập web → vẫn vào bình thường (không hồi quy)', () => {
        const calls = loginHarness({ id: 1, username: 'admin', account_type: ACCOUNT_TYPE.SYSTEM });
        assert.equal(calls.logIn, 1);
        assert.equal(calls.json.ok, true);
    });

    it('tài khoản cũ chưa phân loại (account_type undefined) → không bị chặn nhầm', () => {
        const calls = loginHarness({ id: 2, username: 'legacy' });
        assert.equal(calls.logIn, 1);
    });
});

// ---- Chiều 2: user hệ thống KHÔNG đọc được dữ liệu member ----

describe('account_type · chặn user hệ thống chạm dữ liệu member', () => {
    it('user hệ thống (không có bt_member_account) gọi member context → ném lỗi, không lộ customer', async () => {
        const db = { getModel: () => recModel([{ id: 1, user_id: 10, customer_id: 1 }]) };
        await assert.rejects(
            () => mctx.loadAccount(db, 999),
            /không phải thành viên|chưa được liên kết/i);
    });

    it('member A không đọc được customer của member B', async () => {
        const MA = recModel([
            { id: 1, user_id: 10, customer_id: 1 },
            { id: 2, user_id: 20, customer_id: 2 },
        ]);
        const db = { getModel: () => MA };
        const accA = await mctx.loadAccount(db, 10);
        assert.equal(accA.customer_id, 1);
        assert.notEqual(accA.customer_id, 2);
    });
});

// ---- Nhãn account_type: gán đúng lúc tạo, bất biến khi sửa ----

describe('account_type · gán tại nguồn + bất biến', () => {
    it('bt.member.admin tạo member → account_type=member, force_change_password=true', async () => {
        const Account = recModel([]);
        const MA = recModel([]);
        const MR = recModel([]);
        const Role = recModel([]);
        const models = { user: Account, 'bt.member.account': MA, 'bt.member.region': MR, role: Role };
        const self = Object.assign(Object.create(BtMemberAdmin.prototype), {
            context: undefined,
            db: { getModel: (id) => models[id] || recModel([]) },
        });

        await BtMemberAdmin.prototype.write.call(self, {
            phone: '0900000009', password: 'BtnetMember@123', customer_id: 5,
        });

        const acc = Account.writes[0];
        assert.equal(acc.account_type, ACCOUNT_TYPE.MEMBER);
        assert.equal(acc.force_change_password, true, 'cờ buộc đổi MK phải ghi ở NGUỒN account');
        assert.ok(!('admin' in acc), 'tuyệt đối không set admin cho member');
    });

    it('user.write cập nhật → account_type bị loại bỏ (không nâng member thành system)', async () => {
        const args = { id: 10, name: 'X', account_type: ACCOUNT_TYPE.SYSTEM, is_external: false };
        // Chạy đúng đoạn chuẩn hoá của User.write trên nhánh update, không dựng Model thật.
        const normalized = { ...args };
        if (normalized.id) {
            delete normalized.party_id;
            delete normalized.is_external;
            delete normalized.account_type;
        }
        assert.ok(!('account_type' in normalized),
            'user.write phải xoá account_type khi update — nhãn là bất biến');
        // Chốt bằng chính source: dòng `delete args.account_type` phải tồn tại trong nhánh update.
        assert.match(User.prototype.write.toString(), /delete args\.account_type/);
    });

    it('user.write tạo mới → mặc định system nếu không khai báo member', () => {
        // Trước đây test này soi SOURCE của write(). Việc chuẩn hoá đã tách ra
        // normalizeAccountType() (system/models/user.js) nên kiểm HÀNH VI thay vì chữ trong
        // code — đỡ vỡ mỗi lần refactor mà vẫn chốt đúng điều cần chốt.
        const { normalizeAccountType } = require('../../system/models/user');
        assert.equal(normalizeAccountType(undefined), ACCOUNT_TYPE.SYSTEM,
            'không khai báo thì phải là system');
        assert.equal(normalizeAccountType(ACCOUNT_TYPE.MEMBER), ACCOUNT_TYPE.MEMBER,
            'chỉ giá trị member tường minh mới thành member');
        assert.throws(() => normalizeAccountType('memberr'), /không hợp lệ/,
            'gõ nhầm phải NÉM, không âm thầm thành system');
        // write() vẫn phải gọi hàm chuẩn hoá đó ở nhánh tạo mới.
        assert.match(User.prototype.write.toString(), /normalizeAccountType\(args\.account_type\)/);
    });
});

// ---- Cờ đổi mật khẩu: một nguồn sự thật ----

describe('force_change_password · nguồn sự thật là account', () => {
    it('đổi MK thành công → gỡ cờ ở account (và đồng bộ bảng deprecated)', async () => {
        const Account = recModel([{ id: 10, username: '0900000001', password: '$argon2-hash' }]);
        Account.findForAuth = async () => ({ id: 10, password: '$argon2-hash' });
        const MA = recModel([{ id: 1, user_id: 10, customer_id: 1, must_change_password: true }]);
        const models = { user: Account, 'bt.member.account': MA };
        const self = Object.assign(Object.create(BtMember.prototype), {
            context: undefined,
            user: { id: 10, username: '0900000001' },
            db: {
                getModel: (id) => models[id] || recModel([]),
                app: { auth: { verify: async () => true } },
            },
        });

        await BtMember.prototype.change_password.call(self, {
            old_password: 'OldPass@12345', new_password: 'NewPass@12345',
        });

        const accWrite = Account.writes.find((w) => Number(w.id) === 10);
        assert.equal(accWrite.force_change_password, false, 'phải gỡ cờ tại NGUỒN account');
        assert.equal(accWrite.password, 'NewPass@12345');
        assert.equal(MA.writes[0].must_change_password, false, 'đồng bộ bảng deprecated tới khi contract');
    });

    it('từ chối mật khẩu mới dưới 10 ký tự (giữ policy hiện hành)', async () => {
        const self = Object.assign(Object.create(BtMember.prototype), { context: undefined, db: {}, user: {} });
        await assert.rejects(
            () => BtMember.prototype.change_password.call(self, { old_password: 'x', new_password: 'short' }),
            /10 ký tự/i);
    });
});
