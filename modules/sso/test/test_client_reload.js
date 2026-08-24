/**
 * Nạp lại danh sách client trên MỌI tiến trình.
 *
 * Sự cố có thật (live, 2026-08): thêm client `btcom2026-lab` trên web quản trị, DB có đủ,
 * nhưng người dùng đăng nhập thì nhận "Không có quyền truy cập" kèm log
 * `client_id "btcom2026-lab" không tồn tại`. Nguyên nhân: client được nạp TĨNH vào instance
 * provider, còn reload() chỉ chạy trong đúng tiến trình phục vụ request quản trị — các
 * tiến trình còn lại (pm2 cluster) giữ danh sách cũ cho tới lần restart.
 *
 * Test này khoá lại giao kèo mới: tín hiệu qua kênh pub/sub, tiến trình nào nghe được thì
 * nạp lại; tiến trình phát thì không dựng lại lần hai.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const providerLib = require('../lib/provider');
const secretbox = require('../lib/secretbox');
const { fakeApp, TEST_SECRET } = require('./helpers');

const ISSUER = 'http://127.0.0.1:34098/sso/oidc';

function clientRow(id, name) {
    return {
        id,
        client_id: name,
        client_name: `RP ${name}`,
        client_secret_enc: secretbox.seal(TEST_SECRET, 1, `${name}-secret-value`),
        application_type: 'web',
        token_endpoint_auth_method: 'client_secret_basic',
        allowed_account_types: ['system'],
        required_permission: null,
        first_party: true,
        post_logout_redirect_uris: [],
        backchannel_logout_uri: null,
        active: true,
        _redirect_uris: [`https://${name}.example.test/callback`],
    };
}

/** Thông điệp do MỘT TIẾN TRÌNH KHÁC phát ra. */
function foreignSignal() {
    return JSON.stringify({
        event_type: 'sso_client.changed',
        event_id: '11111111-1111-1111-1111-111111111111',
        timestamp: '2026-08-24T00:00:00.000Z',
        source: 'sso',
        version: 'v1',
        payload: { origin: 'tien-trinh-khac' },
    });
}

let app;
let clients;
const built = [];

before(async () => {
    clients = [clientRow(1, 'rp-a')];
    app = fakeApp({ clients });
    app.config.sso.issuer = ISSUER;

    // Đăng ký TRƯỚC start(): onBuild là chỗ gắn lại listener của provider sau mỗi lần dựng.
    providerLib.onBuild((a, instance) => { built.push(instance) });
    providerLib.listen(app);
    await providerLib.start(app);
});

after(async () => { await providerLib.whenIdle() });

describe('SSO nạp lại client giữa các tiến trình', () => {
    it('should nạp client mới khi nhận tín hiệu từ tiến trình khác', async () => {
        assert.equal(await providerLib.get().Client.find('rp-b'), undefined,
            'điều kiện đầu: tiến trình này chưa biết rp-b');

        // Tiến trình quản trị vừa ghi client mới vào DB rồi phát tín hiệu.
        clients.push(clientRow(2, 'rp-b'));
        await app.db.publish(providerLib.CHANNEL, foreignSignal());
        await providerLib.whenIdle();

        const found = await providerLib.get().Client.find('rp-b');
        assert.ok(found, 'không nạp lại thì mọi request rơi vào tiến trình này đều báo '
            + '"client_id không tồn tại" trong khi DB có đủ');
        assert.equal(found.clientId, 'rp-b');
    });

    it('should bỏ tín hiệu của chính mình — tiến trình phát đã nạp lại đồng bộ rồi', async () => {
        const before_instance = providerLib.get();
        await app.db.publish(providerLib.CHANNEL, JSON.stringify({
            event_type: 'sso_client.changed',
            event_id: '22222222-2222-2222-2222-222222222222',
            timestamp: '2026-08-24T00:00:00.000Z',
            source: 'sso',
            version: 'v1',
            payload: { origin: providerLib.INSTANCE_ID },
        }));
        await providerLib.whenIdle();

        assert.equal(providerLib.get(), before_instance,
            'dựng lại lần hai là vứt bỏ instance vừa dựng xong ngay trong request quản trị');
    });

    it('should bỏ qua thông điệp lạ trên cùng kênh', async () => {
        const before_instance = providerLib.get();
        await app.db.publish(providerLib.CHANNEL, JSON.stringify({ event_type: 'khac.hoan-toan' }));
        await app.db.publish(providerLib.CHANNEL, 'không phải JSON');
        await providerLib.whenIdle();

        assert.equal(providerLib.get(), before_instance);
    });

    it('should giữ nguyên provider đang chạy khi nạp lại thất bại', async () => {
        const before_instance = providerLib.get();
        const issuer = app.config.sso.issuer;
        app.config.sso.issuer = '';   // build() ném ngay ở issuerOf
        try {
            await app.db.publish(providerLib.CHANNEL, foreignSignal());
            await providerLib.whenIdle();

            assert.equal(providerLib.get(), before_instance,
                'cấu hình mới hỏng thì phải giữ instance cũ, không được để provider = null '
                + 'rồi cả cụm trả 503');
            assert.ok(app.logger.entries.some((e) => e.level === 'error'
                && /nạp lại danh sách client theo tín hiệu THẤT BẠI/.test(e.msg)),
            'thất bại im lặng là kiểu hỏng không ai phát hiện cho tới khi RP kêu');
        } finally {
            app.config.sso.issuer = issuer;
        }
    });

    it('should gắn lại listener sau MỖI lần dựng provider', async () => {
        const soFar = built.length;
        await providerLib.reload(app);

        assert.equal(built.length, soFar + 1, 'onBuild phải chạy lại');
        assert.equal(built[built.length - 1], providerLib.get(),
            'listener phải gắn vào instance ĐANG chạy — gắn vào instance cũ thì RP-initiated '
            + 'logout ngừng huỷ express-session mà không có gì báo lỗi');
    });
});

describe('SSO phát tín hiệu đổi client', () => {
    it('should phát envelope chuẩn kèm danh tính tiến trình phát', async () => {
        app.db.published.length = 0;
        await providerLib.broadcast(app);

        const sent = app.db.published.filter((m) => m.channel === providerLib.CHANNEL);
        assert.equal(sent.length, 1, 'quản trị sửa client mà không phát tín hiệu thì các '
            + 'tiến trình khác không bao giờ biết');
        const envelope = JSON.parse(sent[0].message);
        assert.equal(envelope.event_type, 'sso_client.changed');
        assert.equal(envelope.source, 'sso');
        assert.equal(envelope.version, 'v1');
        assert.ok(envelope.event_id && envelope.timestamp);
        assert.equal(envelope.payload.origin, providerLib.INSTANCE_ID);
    });

    it('should không ném khi Redis hỏng — thao tác đã ghi vào DB rồi', async () => {
        const original = app.db.publish;
        app.db.publish = () => Promise.reject(new Error('redis down'));
        try {
            assert.equal(await providerLib.broadcast(app), null);
            assert.ok(app.logger.entries.some((e) => e.level === 'error'
                && /không phát được tín hiệu nạp lại client/.test(e.msg)));
        } finally {
            app.db.publish = original;
        }
    });
});
