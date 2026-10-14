const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const Jimp = require('jimp');

const http = require('http');
const express = require('express');
const { Blob } = require('node:buffer');
const { FormData } = globalThis;

const { middleware, handler, sniffImageMime } = require('../upload');

let dir;

async function tmpFile(name, buf){
    const p = path.join(dir, name);
    await fs.writeFile(p, buf);
    return p;
}

function makeRes(){
    return {
        _status: 200,
        _body: null,
        status(code){ this._status = code; return this; },
        json(body){ this._body = body; return this; },
    };
}

before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xk-upload-'));
});
after(async () => {
    await fs.remove(dir);
});

describe('upload — nhận diện định dạng ảnh theo nội dung', () => {
    it('should detect JPEG, PNG, WebP from magic bytes', async () => {
        const img = new Jimp(4, 4, 0xff0000ff);
        assert.equal(await sniffImageMime(await tmpFile('a.bin', await img.getBufferAsync(Jimp.MIME_JPEG))), 'image/jpeg');
        assert.equal(await sniffImageMime(await tmpFile('b.bin', await img.getBufferAsync(Jimp.MIME_PNG))), 'image/png');
        const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]);
        assert.equal(await sniffImageMime(await tmpFile('c.bin', webp)), 'image/webp');
    });

    it('should return null for non-image content', async () => {
        assert.equal(await sniffImageMime(await tmpFile('x.txt', Buffer.from('hello world, not an image'))), null);
        assert.equal(await sniffImageMime(await tmpFile('empty.bin', Buffer.alloc(0))), null);
    });

    // Hồi quy: app tài xế (Dart http) gửi ảnh JPEG với Content-Type application/octet-stream → 400.
    it('should accept a real JPEG sent as application/octet-stream', async () => {
        const jpeg = await new Jimp(8, 8, 0x00ff00ff).getBufferAsync(Jimp.MIME_JPEG);
        const file = {
            path: await tmpFile('upload-1', jpeg), originalname: 'scaled_photo.jpg', filename: 'abcdef123456',
            mimetype: 'application/octet-stream', size: jpeg.length,
        };
        const res = makeRes();
        await handler({ files: [file], db: { app: { app_dir: dir } } }, res, () => {});
        assert.equal(res._status, 200, JSON.stringify(res._body));
        assert.equal(res._body[0].mimetype, 'image/jpeg');
        assert.match(res._body[0].url, /^\/attachments\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{32}-scaled_photo\.jpg$/);
        assert.ok(await fs.pathExists(path.join(dir, 'public', res._body[0].url)), 'ảnh phải nằm trên đĩa local khi chưa cấu hình object storage');
    });

    it('should reject a non-image even when client claims image/jpeg', async () => {
        const file = {
            path: await tmpFile('upload-2', Buffer.from('<script>alert(1)</script>')), originalname: 'x.jpg',
            filename: 'ffee00112233', mimetype: 'image/jpeg', size: 25,
        };
        const res = makeRes();
        await handler({ files: [file], db: { app: { app_dir: dir } } }, res, () => {});
        assert.equal(res._status, 400);
        assert.match(res._body.message, /Định dạng ảnh không hợp lệ/);
    });
});

// Hồi quy: multer mặc định đọc tên file theo latin1 → "Ảnh thử.jpg" thành "áº¢nh thá»­.jpg"
// (trình duyệt và app Dart gửi tên file UTF-8). Chạy qua multer thật bằng một request multipart.
describe('upload — tên file tiếng Việt', () => {
    it('should giữ đúng tên UTF-8 và tạo key không dấu dễ đọc', async () => {
        const app = express();
        app.post('/upload', (req, res, next) => { req.db = { app: { app_dir: dir } }; next(); }, middleware, handler);
        const server = http.createServer(app);
        await new Promise(r => server.listen(0, '127.0.0.1', r));
        try {
            const jpeg = await new Jimp(8, 8, 0x0000ffff).getBufferAsync(Jimp.MIME_JPEG);
            const fd = new FormData();
            fd.append('files', new Blob([jpeg], { type: 'image/jpeg' }), 'Ảnh thử lưu trữ.jpg');
            const r = await fetch(`http://127.0.0.1:${server.address().port}/upload`, { method: 'POST', body: fd });
            const body = await r.json();
            assert.equal(r.status, 200, JSON.stringify(body));
            assert.equal(body[0].originalname, 'Ảnh thử lưu trữ.jpg');
            assert.match(body[0].url, /^\/attachments\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{32}-anh_thu_luu_tru\.jpg$/);
        } finally {
            server.close();
        }
    });
});

