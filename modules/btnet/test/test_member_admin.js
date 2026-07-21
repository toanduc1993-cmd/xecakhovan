const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtMemberAdmin = require('../models/bt.member.admin');
const auth = require('../auth');

/**
 * Orchestration provisioning (option A). Gọi method trên prototype với `this` giả (db mock) —
 * KHÔNG dựng Model thật (tránh phụ thuộc Postgres), như test_member_isolation.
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
function fakeThis(models) {
    // Base trên prototype để các helper (_member_role_id, _ensure_region) reachable qua `this`.
    return Object.assign(Object.create(BtMemberAdmin.prototype), {
        context: undefined,
        db: { getModel: (id) => models[id] || recModel([]) },
    });
}

describe('bt.member.admin.write · tạo mới member', () => {
    it('tạo account (username=SĐT, có role bt_member) + bt_member_account + bt_member_region', async () => {
        const Account = recModel([]);
        const MA = recModel([]);
        const MR = recModel([]);
        const Role = recModel([]);
        const self = fakeThis({ user: Account, 'bt.member.account': MA, 'bt.member.region': MR, role: Role });

        const res = await BtMemberAdmin.prototype.write.call(self, {
            phone: '0900000001', password: 'BtnetMember@123', name: 'Test',
            customer_id: 5, group_id: 3, region_id: 7,
        });

        // Role bt_member được tạo
        assert.equal(Role.writes[0].granted, auth.MEMBER.id);
        // Account tạo với username=SĐT + gán role (KHÔNG admin)
        const acc = Account.writes[0];
        assert.equal(acc.username, '0900000001');
        assert.equal(acc.password, 'BtnetMember@123');
        assert.deepEqual(acc.roles, [Role.rows[0].id]);
        assert.ok(!('admin' in acc)); // tuyệt đối không set admin
        // bt_member_account link đúng + buộc đổi MK lần đầu
        const ma = MA.writes[0];
        assert.equal(ma.customer_id, 5);
        assert.equal(ma.group_id, 3);
        assert.equal(ma.current_region_id, 7);
        assert.equal(ma.must_change_password, true);
        // bt_member_region tạo
        assert.equal(MR.writes[0].customer_id, 5);
        assert.equal(MR.writes[0].region_id, 7);
        assert.ok(res.id);
    });

    it('từ chối khi thiếu SĐT / mật khẩu / khách hàng', async () => {
        const self = fakeThis({ user: recModel([]), 'bt.member.account': recModel([]), 'bt.member.region': recModel([]), role: recModel([]) });
        await assert.rejects(() => BtMemberAdmin.prototype.write.call(self, { password: 'x', customer_id: 1 }), /số điện thoại/i);
        await assert.rejects(() => BtMemberAdmin.prototype.write.call(self, { phone: '09', customer_id: 1 }), /mật khẩu/i);
        await assert.rejects(() => BtMemberAdmin.prototype.write.call(self, { phone: '09', password: 'x' }), /khách hàng/i);
    });

    it('coerce id khi model-select trả về object (không phải id thô)', async () => {
        const Account = recModel([]);
        const MA = recModel([]);
        const MR = recModel([]);
        const Role = recModel([]);
        const self = fakeThis({ user: Account, 'bt.member.account': MA, 'bt.member.region': MR, role: Role });
        await BtMemberAdmin.prototype.write.call(self, {
            phone: '0900000002', password: 'BtnetMember@123',
            customer_id: { id: 5, name: 'KH' }, group_id: { id: 3 }, region_id: { id: 7 },
        });
        const ma = MA.writes[0];
        assert.equal(ma.customer_id, 5); // đã bóc .id, không lưu object
        assert.equal(ma.group_id, 3);
        assert.equal(ma.current_region_id, 7);
    });

    it('chặn SĐT đã có tài khoản', async () => {
        const Account = recModel([{ id: 1, username: '0900000001' }]);
        const self = fakeThis({ user: Account, 'bt.member.account': recModel([]), 'bt.member.region': recModel([]), role: recModel([]) });
        await assert.rejects(
            () => BtMemberAdmin.prototype.write.call(self, { phone: '0900000001', password: 'BtnetMember@123', customer_id: 1 }),
            /đã có tài khoản/i,
        );
    });
});

describe('bt.member.admin.write · cập nhật member', () => {
    it('cập nhật account + bt_member_account (không tạo mới)', async () => {
        const Account = recModel([{ id: 10, username: '09', name: 'Cũ', active: true }]);
        const MA = recModel([{ id: 2, user_id: 10, customer_id: 5, group_id: 3, current_region_id: 7 }]);
        const MR = recModel([{ id: 1, customer_id: 5, region_id: 7 }]);
        const self = fakeThis({ user: Account, 'bt.member.account': MA, 'bt.member.region': MR, role: recModel([]) });

        await BtMemberAdmin.prototype.write.call(self, { id: 2, name: 'Mới', group_id: 4 });
        assert.equal(Account.writes[0].id, 10);
        assert.equal(Account.writes[0].name, 'Mới');
        assert.equal(MA.writes[0].group_id, 4);
        assert.equal(MA.writes[0].current_region_id, 7); // giữ nguyên khi không truyền
    });
});

describe('bt.member.admin · reset_password / set_active', () => {
    it('reset_password đặt MK mới trên account + buộc đổi MK', async () => {
        const Account = recModel([{ id: 10 }]);
        const MA = recModel([{ id: 2, user_id: 10 }]);
        const self = fakeThis({ user: Account, 'bt.member.account': MA });
        await BtMemberAdmin.prototype.reset_password.call(self, 2, { password: 'NewPass@12345' });
        assert.equal(Account.writes[0].password, 'NewPass@12345');
        assert.equal(MA.writes[0].must_change_password, true);
    });

    it('set_active khóa/mở account', async () => {
        const Account = recModel([{ id: 10, active: true }]);
        const MA = recModel([{ id: 2, user_id: 10 }]);
        const self = fakeThis({ user: Account, 'bt.member.account': MA });
        await BtMemberAdmin.prototype.set_active.call(self, 2, { active: false });
        assert.equal(Account.writes[0].active, false);
    });
});
