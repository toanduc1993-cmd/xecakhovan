const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');
const { htmlToText } = require('../lib/html_text');
const required = true;

/**
 * bt.member.post — Bài viết khuyến mại hiển thị trên App Member.
 *
 * Admin (web) soạn bằng trình soạn thảo → `body` có thể là HTML; app render Text thuần nên
 * facade trả thêm `body_text` đã bóc thẻ (giống mô tả sản phẩm).
 *
 * Hiển thị = active AND đang trong cửa sổ publish_from..publish_to (NULL = không giới hạn).
 */
class BtMemberPost extends Model {
    constructor(db) {
        super('bt_member_post', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            title: { datatype: DATATYPES.STRING, required, label: 'Tiêu đề' },
            summary: { datatype: DATATYPES.STRING, label: 'Tóm tắt' },
            body: { datatype: DATATYPES.TEXT, label: 'Nội dung' },
            image_url: { datatype: DATATYPES.STRING, label: 'Ảnh' },
            image_key: { datatype: DATATYPES.STRING, label: 'MinIO key' },
            active: { datatype: DATATYPES.BOOLEAN, label: 'Hiển thị' },
            publish_from: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Đăng từ' },
            publish_to: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Đăng đến' },
            sort_order: { datatype: DATATYPES.INTEGER, label: 'Thứ tự' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            delete: auth.MANAGE,
            // App Member
            published: auth.MEMBER.id,
            detail: auth.MEMBER.id,
        };
    }

    /**
     * Đang trong cửa sổ xuất bản? (NULL = không giới hạn đầu đó).
     * Lọc ở JS thay vì domain prefix có NULL — đơn giản, không phụ thuộc cú pháp DSL, và số
     * lượng bài viết rất nhỏ nên không ảnh hưởng hiệu năng.
     */
    _is_live(r, now) {
        if (!r.active) return false;
        if (r.publish_from && new Date(r.publish_from) > now) return false;
        if (r.publish_to && new Date(r.publish_to) < now) return false;
        return true;
    }

    /** PRM — Danh sách bài viết đang đăng. body { limit?, offset? } → [post...] (không kèm body). */
    async published(arg) {
        arg = arg || {};
        await mctx.loadAccount(this.db, this.user.id, this.context); // chỉ thành viên hợp lệ
        const now = new Date();
        const all = await this.search([['active', '=', true]], {
            orderBy: 'sort_order DESC, id DESC',
            limit: 100,
        });
        const limit = Math.min(Number(arg.limit) || 20, 50);
        const offset = Number(arg.offset) || 0;
        const rows = (all || []).filter((r) => this._is_live(r, now)).slice(offset, offset + limit);
        // Danh sách KHÔNG trả `body` (nặng) — chỉ tóm tắt.
        return rows.map((r) => ({
            id: r.id,
            title: r.title,
            summary: r.summary || '',
            image_url: r.image_url || '',
            publish_from: r.publish_from,
        }));
    }

    /** PRM — Chi tiết 1 bài viết đang đăng. body { id } → {..., body_text}. */
    async detail(arg) {
        arg = arg || {};
        const id = Number(arg.id || arg);
        if (!id) throw new Error('Thiếu id bài viết');
        await mctx.loadAccount(this.db, this.user.id, this.context);
        const now = new Date();
        const rows = await this.search([['id', '=', id]], { limit: 1 });
        const r = rows && rows[0];
        if (!r || !this._is_live(r, now)) throw new Error('Bài viết không tồn tại hoặc đã ngừng hiển thị');
        return {
            id: r.id,
            title: r.title,
            summary: r.summary || '',
            image_url: r.image_url || '',
            publish_from: r.publish_from,
            // App render Text thuần → bóc thẻ HTML từ trình soạn thảo.
            body_text: htmlToText(r.body),
        };
    }
}

module.exports = BtMemberPost;
