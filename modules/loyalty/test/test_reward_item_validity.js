const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RewardItem = require('../models/loyalty.reward.item');
const ictDayBoundary = RewardItem.ictDayBoundary;

/**
 * Regression: chọn ngày 30/6 ở trình duyệt GMT+7 (gửi local-midnight = ...T17:00Z) trên
 * server chạy UTC từng bị cắt thành 29/6 (moment().startOf('day') theo TZ server).
 * ictDayBoundary diễn giải theo lịch +07 nên KHÔNG phụ thuộc TZ tiến trình — chỉ dùng
 * các phép UTC (getTime, getUTCFullYear, Date.UTC) nên kết quả ổn định ở mọi TZ.
 */
describe('[RewardItem] ictDayBoundary (chuẩn hoá ngày hiệu lực theo +07)', () => {
    const PICK_30_06_GMT7 = '2026-06-29T17:00:00.000Z'; // 30/06 00:00 +07

    it('should giữ ĐÚNG ngày 30/6 cho valid_from (không lệch -1 ngày)', () => {
        const vf = ictDayBoundary(PICK_30_06_GMT7, false);
        // 30/06 00:00:00 +07 = 29/06 17:00 UTC
        assert.equal(vf.toISOString(), '2026-06-29T17:00:00.000Z');
    });

    it('should đặt valid_to = CUỐI ngày 30/6 (+07) → bao trùm trọn ngày', () => {
        const vt = ictDayBoundary(PICK_30_06_GMT7, true);
        // 30/06 23:59:59.999 +07 = 30/06 16:59:59.999 UTC
        assert.equal(vt.toISOString(), '2026-06-30T16:59:59.999Z');
    });

    it('should robust khi client gửi UTC-midnight 30/6 → vẫn ra ngày 30/6 (+07)', () => {
        const vf = ictDayBoundary('2026-06-30T00:00:00.000Z', false);
        const wall = new Date(vf.getTime() + 7 * 3600 * 1000);
        assert.equal(wall.toISOString().slice(0, 10), '2026-06-30');
    });

    it('should trả null khi rỗng/không hợp lệ', () => {
        assert.equal(ictDayBoundary(null, false), null);
        assert.equal(ictDayBoundary('', true), null);
        assert.equal(ictDayBoundary('not-a-date', false), null);
    });

    it('should ổn định bất kể TZ tiến trình (chỉ dùng UTC ops)', () => {
        // Giá trị tuyệt đối — đúng dù chạy ở UTC hay GMT+7.
        assert.equal(ictDayBoundary('2026-01-15T10:30:00.000Z', false).toISOString(), '2026-01-14T17:00:00.000Z');
        assert.equal(ictDayBoundary('2026-01-15T10:30:00.000Z', true).toISOString(), '2026-01-15T16:59:59.999Z');
    });
});
