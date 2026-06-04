const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { FREQ, isValidFreq, freqPerMonth, normalizeWeekdays } = require('../lib/freq');
const { diffMinutes, computeWorkedMinutes, computeDurationMinutes } = require('../lib/time');
const { hasDuplicateCustomerInRoute } = require('../lib/validators');
const { DEFAULT_SETTINGS, buildRules, parseBool, parseJson } = require('../lib/settings');

describe('E-BE-2 · lib/freq', () => {
    it('FREQ map đúng số lần/tháng', () => {
        assert.deepEqual(FREQ, { F1: 1, F2: 2, F4: 4, F8: 8 });
        assert.equal(freqPerMonth('F4'), 4);
        assert.equal(freqPerMonth('F3'), 0);
    });
    it('isValidFreq nhận F1/F2/F4/F8, loại khác', () => {
        for (const f of ['F1', 'F2', 'F4', 'F8']) assert.ok(isValidFreq(f));
        for (const f of ['F3', 'f1', '', null, 'X']) assert.equal(isValidFreq(f), false);
    });
    it('normalizeWeekdays loại trùng, sắp xếp, chặn ngoài 0..7', () => {
        assert.deepEqual(normalizeWeekdays([4, 2, 2, 4]), [2, 4]);
        assert.deepEqual(normalizeWeekdays([8, 9, -1, 3]), [3]);
        assert.deepEqual(normalizeWeekdays('x'), []);
    });
    it('weekday 0 = không giới hạn → [0]', () => {
        assert.deepEqual(normalizeWeekdays([0, 2, 4]), [0]);
    });
});

describe('E-BE-2 · lib/time', () => {
    it('diffMinutes tính đúng', () => {
        assert.equal(diffMinutes('2026-06-01T08:00:00Z', '2026-06-01T16:00:00Z'), 480);
    });
    it('thiếu/không hợp lệ/âm → 0', () => {
        assert.equal(diffMinutes(null, '2026-06-01T16:00:00Z'), 0);
        assert.equal(diffMinutes('2026-06-01T16:00:00Z', '2026-06-01T08:00:00Z'), 0);
        assert.equal(diffMinutes('bad', 'worse'), 0);
    });
    it('worked & duration là cùng phép tính', () => {
        assert.equal(computeWorkedMinutes, diffMinutes);
        assert.equal(computeDurationMinutes, diffMinutes);
    });
});

describe('E-BE-2 · lib/validators', () => {
    it('phát hiện trùng customer trong tuyến', () => {
        const lines = [{ id: 1, customer: 115 }, { id: 2, customer: 116 }];
        assert.equal(hasDuplicateCustomerInRoute(lines, 115), true);
        assert.equal(hasDuplicateCustomerInRoute(lines, 117), false);
    });
    it('bỏ qua chính dòng đang sửa (excludeId)', () => {
        const lines = [{ id: 1, customer: 115 }];
        assert.equal(hasDuplicateCustomerInRoute(lines, 115, 1), false);
    });
});

describe('E-BE-2 · lib/settings', () => {
    it('có đủ 11 setting, id prefix route.', () => {
        assert.equal(DEFAULT_SETTINGS.length, 11);
        for (const s of DEFAULT_SETTINGS) assert.match(s.id, /^route\./);
    });
    it('buildRules default khớp Contract §1.1', () => {
        const r = buildRules();
        assert.equal(r.checkin_radius_m, 100);
        assert.equal(r.allow_offline_order, true);
        assert.deepEqual(r.required_steps, ['checkin', 'checkout']);
        assert.equal(r.offroute_order_policy, 'deny');
        assert.equal(r.offroute_need_approval, true);
        // FIX-BE-2: rules sync (sync_bootstrap) phải phơi cờ ép camera + ảnh check-in cho App
        assert.equal(r.checkin_camera_only, true);
        assert.equal(r.checkin_photo_required, true);
        assert.equal(r.checkin_photo_max_age_sec, 180);
    });
    it('buildRules override giá trị thô từ res.setting', () => {
        const r = buildRules({ 'route.checkin_radius_m': '150', 'route.allow_offline_order': 'false' });
        assert.equal(r.checkin_radius_m, 150);
        assert.equal(r.allow_offline_order, false);
    });
    it('parseBool & parseJson chịu lỗi', () => {
        assert.equal(parseBool('true'), true);
        assert.equal(parseBool('0'), false);
        assert.deepEqual(parseJson('[1,2]', []), [1, 2]);
        assert.deepEqual(parseJson('not-json', ['fallback']), ['fallback']);
    });
});
