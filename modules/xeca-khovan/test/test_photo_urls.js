const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { absolutePhotos } = require('../lib/transition');

describe('Sự kiện gửi Lilog — URL ảnh đầy đủ (SPEC §10.6)', () => {
    const photos = [
        { url: '/attachments/ab/cd/x.jpg', kind: 'goods' },
        { url: 'https://cdn.example.com/y.jpg', kind: 'receipt' },
    ];

    it('should ghép public_url vào URL tương đối, giữ nguyên URL đã đầy đủ', () => {
        assert.deepEqual(absolutePhotos(photos, 'https://khovan.xeca.vn'), [
            { url: 'https://khovan.xeca.vn/attachments/ab/cd/x.jpg', kind: 'goods' },
            { url: 'https://cdn.example.com/y.jpg', kind: 'receipt' },
        ]);
    });

    it('should bỏ / cuối của public_url', () => {
        assert.equal(absolutePhotos(photos, 'https://khovan.xeca.vn/')[0].url, 'https://khovan.xeca.vn/attachments/ab/cd/x.jpg');
    });

    it('should giữ URL tương đối khi chưa đặt public_url', () => {
        assert.deepEqual(absolutePhotos(photos, ''), photos);
    });

    it('should NOT sửa mảng ảnh gốc (DB vẫn lưu đường dẫn tương đối)', () => {
        absolutePhotos(photos, 'https://khovan.xeca.vn');
        assert.equal(photos[0].url, '/attachments/ab/cd/x.jpg');
    });

    it('should không ghép vào URL dạng //host/...', () => {
        assert.equal(absolutePhotos([{ url: '//evil.test/x.jpg' }], 'https://khovan.xeca.vn')[0].url, '//evil.test/x.jpg');
    });
});
