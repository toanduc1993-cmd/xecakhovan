/**
 * Đăng xuất một lần, out mọi nơi.
 *
 * Hai chiều:
 *  1. RP-initiated (/sso/oidc/session/end): oidc-provider huỷ phiên SSO của nó, còn
 *     express-session của lilog thì KHÔNG tự mất. Thiếu vế này thì user "đăng xuất" xong
 *     quay lại lilog vẫn đang đăng nhập, và RP kế tiếp lại được SSO vào ngay — logout giả.
 *     Xử lý bằng listener 'end_session.success' (đăng ký ở registerHooks).
 *  2. Đăng xuất tại web lilog (/system/logout): phải bắn back-channel logout tới các RP.
 *     Chạy qua queue vì đây là side-effect gọi mạng ra ngoài: không được để RP chậm/chết
 *     làm treo response logout của người dùng, và cần retry.
 */
const providerLib = require('./provider');
const { RedisAdapter } = require('./adapter');

const QUEUE = 'sso-logout';

/**
 * Huỷ mọi phiên SSO của một tài khoản và báo cho các RP.
 * Idempotent: gọi lại khi phiên đã mất chỉ là no-op — đúng yêu cầu của consumer queue.
 */
async function logoutAccount(app, sub) {
    const provider = providerLib.get();
    if (!provider) {
        // Provider chưa dựng xong (app vừa restart). Ném để queue retry thay vì nuốt.
        throw new Error('SSO: provider chưa sẵn sàng, hoãn back-channel logout');
    }

    const ids = await RedisAdapter.sessionIdsForAccount(sub);
    let notified = 0;
    let failed = 0;

    for (const id of ids) {
        const session = await provider.Session.find(id);
        if (!session) { continue }

        const clientIds = Object.keys(session.authorizations || {});
        for (const clientId of clientIds) {
            const client = await provider.Client.find(clientId);
            if (!client || !client.backchannelLogoutUri) { continue }
            try {
                await client.backchannelLogout(session.accountId, session.sidFor(clientId));
                notified += 1;
            } catch (e) {
                // RP không nhận được thông báo là chuyện của RP đó — không được kéo theo các
                // RP còn lại và không được chặn việc huỷ phiên phía lilog. Ghi log, đi tiếp.
                failed += 1;
                app.logger.error({ err: e.message, client_id: clientId, sub },
                    'SSO: back-channel logout tới RP thất bại');
            }
        }
        await session.destroy();
    }

    app.logger.info({ sub, sessions: ids.length, notified, failed }, 'SSO: đã đăng xuất khỏi các RP');
    return { sessions: ids.length, notified, failed };
}

/** Đưa việc thông báo RP vào queue. Gọi SAU khi express-session đã bị huỷ. */
function enqueue(app, sub) {
    if (!sub) { return Promise.resolve(null) }
    return app.db.createJob(QUEUE, { sub }, { attempts: 5 })
        .catch((e) => {
            app.logger.error({ err: e.message, sub }, 'SSO: không đẩy được job back-channel logout');
            return null;
        });
}

/** Worker. Gọi một lần ở root.init(). */
function listen(app) {
    const queue = app.db.queue(QUEUE);
    queue.process(2, async (job) => {
        const { sub } = job.data || {};
        if (!sub) { return true }
        await logoutAccount(app, sub);
        return true;
    });
    queue.on('failed', (job, err) => {
        app.logger.error({ err: err.message, sub: job.data && job.data.sub, attempts: job.attemptsMade },
            'SSO: job back-channel logout thất bại');
    });
}

/**
 * Nối phiên SSO với express-session theo chiều RP → lilog.
 * ctx.req của Koa CHÍNH LÀ đối tượng request Node mà express-session đã gắn `session` lên,
 * nên đọc được req.session ở đây.
 */
function registerProviderHooks(app, provider) {
    provider.on('end_session.success', (ctx) => {
        const req = ctx.req;
        if (req && req.session && typeof req.session.destroy === 'function') {
            req.session.destroy((err) => {
                if (err) {
                    app.logger.error({ err: err.message }, 'SSO: huỷ express-session sau RP-initiated logout thất bại');
                }
            });
        }
    });
    provider.on('backchannel.error', (ctx, err, client) => {
        app.logger.error({ err: err && err.message, client_id: client && client.clientId },
            'SSO: back-channel logout thất bại (luồng RP-initiated)');
    });
}

module.exports = { QUEUE, logoutAccount, enqueue, listen, registerProviderHooks };
