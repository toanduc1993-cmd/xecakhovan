const {
    BaseProvider
} = require('template-core/services/providers');
const axios = require('axios');

/**
 * Telegram Bot Provider.
 *
 * Gửi message: nhận input format giống Mattermost
 *   { channel_id, message, root_id, props: { attachments: [{ text, actions: [...] }] } }
 * để code gọi (modules/mattermost/api.js) không cần đổi khi switch provider.
 *
 * Mapping:
 *   - channel_id / user_id        -> chat_id (Telegram: user_id == chat_id trong private chat)
 *   - message                     -> text (parse_mode Markdown)
 *   - root_id                     -> reply_to_message_id
 *   - props.attachments[].text    -> prepend vào text
 *   - props.attachments[].actions -> inline_keyboard, callback_data = JSON(context)
 *
 * Callback nhận về theo format Telegram native — xử lý ở route riêng, không qua provider.
 */
class Telegram extends BaseProvider {
    constructor(opts) {
        super(opts);
        this.opts = Object.assign({
            baseURL: 'https://api.telegram.org',
            token: '',
            webhook_token: '',
            parse_mode: 'Markdown',
        }, opts);
        this._logger = opts.logger;
        this._api = axios.create({
            baseURL: this.opts.baseURL + '/bot' + this.opts.token,
            timeout: 30000,
        });
    }

    static get_config() {
        return {
            id: 'telegram',
            name: 'Telegram',
            config_template: {
                baseURL: 'https://api.telegram.org',
                token: '',
                webhook_token: '',
                parse_mode: 'Markdown',
            }
        }
    }

    webhook_token() {
        return this.opts.webhook_token;
    }

    integration_url() {
        // Telegram không dùng integration url cho buttons — callback đi qua bot webhook.
        // Giữ method để tương thích với code gọi, trả '' là OK vì callback_data đã chứa context.
        return '';
    }

    async send_text(to, body) {
        return this.send({ channel_id: to, message: body });
    }

    async send(message) {
        const payload = this._build_payload(message);
        const data = await this._call('sendMessage', payload);
        return { id: data.message_id, chat_id: data.chat && data.chat.id, raw: data };
    }

    async send_direct(user_id, message) {
        return this.send(Object.assign({}, message, { channel_id: user_id }));
    }

    async create_direct_message(user_id) {
        // Telegram: chat_id của private chat chính là user_id, không cần tạo channel riêng.
        return { id: user_id };
    }

    async test() {
        const me = await this._call('getMe', {});
        return { message: 'Ok', bot: me };
    }

    _build_payload(message) {
        const text_parts = [];
        if (message.message) text_parts.push(String(message.message));

        const attachments = (message.props && message.props.attachments) || [];
        const keyboard_rows = [];
        for (const att of attachments) {
            if (att.text) text_parts.push(String(att.text));
            if (att.actions && att.actions.length) {
                const row = att.actions.map(a => ({
                    text: a.name || a.id || 'Action',
                    callback_data: JSON.stringify((a.integration && a.integration.context) || { id: a.id }),
                }));
                keyboard_rows.push(row);
            }
        }

        const payload = {
            chat_id: message.channel_id,
            text: text_parts.join('\n\n') || ' ',
        };
        if (this.opts.parse_mode) payload.parse_mode = this.opts.parse_mode;
        if (message.root_id) payload.reply_to_message_id = message.root_id;
        if (keyboard_rows.length) payload.reply_markup = { inline_keyboard: keyboard_rows };
        return payload;
    }

    async _call(method, params) {
        try {
            this._logger && this._logger.debug({ method, params }, 'request ' + this.id);
            const { data } = await this._api.post('/' + method, params, {
                headers: { 'Content-Type': 'application/json' },
            });
            if (!data || data.ok !== true) {
                const err = new Error((data && data.description) || 'Telegram API error');
                err.response = data;
                throw err;
            }
            this._logger && this._logger.info({ method }, this.id + ' response');
            return data.result;
        } catch (e) {
            if (e.response && e.response.data) {
                const err = new Error(e.response.data.description || 'Telegram API error');
                err.response = e.response.data;
                throw err;
            }
            throw e;
        }
    }
}

module.exports = Telegram;
