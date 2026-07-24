const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');
const { htmlToText } = require('../lib/html_text');
const required = true;

/**
 * Loại bài viết. Bảng dùng chung cho nhiều mục đích, app lọc theo `category`.
 * Thêm loại mới: khai ở đây là admin + API tự có (không phải sửa schema).
 */
const CATEGORIES = [
    { code: 'promotion', text: 'Khuyến mãi' },
    { code: 'news', text: 'Tin tức' },
    { code: 'guide', text: 'Hướng dẫn' },
    { code: 'policy', text: 'Chính sách' },
];
const CATEGORY_CODES = CATEGORIES.map((c) => c.code);

/**
 * bt.member.post — Bài viết hiển thị trên App Member (khuyến mãi / tin tức / hướng dẫn / chính sách).
 *
 * Admin (web) soạn bằng rich-text (TinyMCE) → `body` là HTML; app render HTML (flutter_html).
 * Kèm `body_text` đã bóc thẻ làm dự phòng cho client cũ / khi render HTML lỗi.
 *
 * Hiển thị = active AND đang trong cửa sổ publish_from..publish_to (NULL = không giới hạn).
 */
class BtMemberPost extends Model {
    constructor(db) {
        super('bt_member_post', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            title: { datatype: DATATYPES.STRING, required, label: 'Tiêu đề' },
            // Loại bài viết — app lọc theo đây (mặc định 'promotion' cho dữ liệu cũ).
            category: { datatype: DATATYPES.SHORT_STRING, label: 'Loại bài viết' },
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
            categories: auth.MEMBER.id,
        };
    }

    /** Danh sách loại bài viết (App/admin dựng bộ lọc). body {} → [{code, text}]. */
    async categories() {
        return CATEGORIES;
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

    /**
     * PRM — Bài viết đang đăng. body { category?, limit?, offset? } → [post...] (không kèm body).
     * `category` = promotion | news | guide | policy; không truyền ⇒ lấy tất cả loại.
     * Giá trị lạ bị bỏ qua (không lọc) thay vì trả rỗng khó hiểu.
     */
    async published(arg) {
        arg = arg || {};
        await mctx.loadAccount(this.db, this.user.id, this.context); // chỉ thành viên hợp lệ
        const now = new Date();
        const domains = [['active', '=', true]];
        if (arg.category && CATEGORY_CODES.includes(arg.category)) {
            domains.push(['category', '=', arg.category]);
        }
        const all = await this.search(domains, {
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
            category: r.category || 'promotion',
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
            category: r.category || 'promotion',
            summary: r.summary || '',
            image_url: r.image_url || '',
            publish_from: r.publish_from,
            // App render HTML (flutter_html) để giữ định dạng người soạn nhập.
            body: r.body || '',
            // Bản text thuần: dự phòng cho client cũ / khi render HTML lỗi.
            body_text: htmlToText(r.body),
        };
    }
}

module.exports = BtMemberPost;
