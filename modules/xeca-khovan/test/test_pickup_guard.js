/**
 * transition.js — quy tắc dùng chung khi thao tác (YCBS-01). Chặn b8–b12 khi Lilog chưa xuất kho đã bỏ: Lilog xuất phiếu
 * chuyển kho TRƯỚC khi tài xế nhận hàng (D08), điều kiện nằm ở guard pick_up (test_state_machine).
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {effectiveTime, versionLess, grantedFn} = require('../lib/transition');

describe('Giờ thao tác khi ngoại tuyến (YCBS-01 §12.1)', () => {
    const NOW = new Date('2026-10-23T09:00:00+07:00');

    it('should use the device action time when the device clock is within 5 minutes of the server', () => {
        const r = effectiveTime({client_time: '2026-10-23T08:00:00+07:00', device_now: '2026-10-23T09:03:00+07:00'}, NOW);
        assert.equal(r.at.toISOString(), new Date('2026-10-23T08:00:00+07:00').toISOString());
        assert.equal(r.flag, false);
        assert.equal(r.skew, 3 * 60 * 1000);
    });

    it('should fall back to server time and flag when the device clock is off by more than 5 minutes', () => {
        const r = effectiveTime({client_time: '2026-10-23T08:00:00+07:00', device_now: '2026-10-23T09:10:00+07:00'}, NOW);
        assert.equal(r.at, NOW);
        assert.equal(r.flag, true);
    });

    it('should use server time when no client time is sent', () => {
        assert.equal(effectiveTime({}, NOW).at, NOW);
    });
});

describe('Buộc cập nhật app (YCBS-01 §12.3)', () => {
    it('should compare semantic versions', () => {
        assert.equal(versionLess('1.0.0', '1.1.0'), true);
        assert.equal(versionLess('1.1.0', '1.1.0'), false);
        assert.equal(versionLess('1.10.0', '1.9.9'), false);
        assert.equal(versionLess('1.0.0+6', '1.0.1'), true);
    });
});

describe('Quyền bước cấp tường minh — Quản trị không thao tác nghiệp vụ (T5, D06)', () => {
    const db = {app: {auth: {permissionKey: {kv_b03_confirm: 3}}}};
    it('should ignore the admin flag and read only role grants', () => {
        const admin = {admin: true, permissions: {get: () => false}};
        assert.equal(grantedFn(db, admin)('kv_b03_confirm'), false);
        const ops = {permissions: {get: k => k === 3}};
        assert.equal(grantedFn(db, ops)('kv_b03_confirm'), true);
        assert.equal(grantedFn(db, ops)('kv_unknown'), false);
    });
});
