const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');
const required = true;

/**
 * bt.member.banner — Banner hiển thị trên trang chủ App Member.
 *
 * position quyết định chỗ hiển thị trong app:
 *   carousel    — băng banner vuốt ngang giữa trang chủ (mặc định)
 *   home_header — ảnh nền đầu trang chủ VÀ trang tài khoản; app làm mờ + phủ gradient
 *                 (không bắt chạm).
 *                 Độ mờ/độ phủ chỉnh được ở blur_sigma (0..30) và overlay_opacity (0..100%).
 *
 * link_type quyết định hành vi khi chạm banner:
 *   none    — chỉ hiển thị
 *   post    — mở bài viết khuyến mại (link_value = bt_member_post.id)
 *   product — mở chi tiết sản phẩm (link_value = product.id)
 *   url     — mở link ngoài
 * Hiển thị = active AND đang trong cửa sổ publish_from..publish_to (NULL = không giới hạn).
 */
class BtMemberBanner extends Model {
    constructor(db) {
        super('bt_member_banner', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            title: { datatype: DATATYPES.STRING, required, label: 'Tiêu đề' },
            image_url: { datatype: DATATYPES.STRING, required, label: 'Ảnh' },
            image_key: { datatype: DATATYPES.STRING, label: 'MinIO key' },
            position: { datatype: DATATYPES.SHORT_STRING, label: 'Vị trí' },
            blur_sigma: { datatype: DATATYPES.INTEGER, label: 'Độ mờ ảnh nền' },
            overlay_opacity: { datatype: DATATYPES.INTEGER, label: 'Độ phủ lớp xanh (%)' },
            link_type: { datatype: DATATYPES.SHORT_STRING, label: 'Loại liên kết' },
            link_value: { datatype: DATATYPES.STRING, label: 'Giá trị liên kết' },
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
            active_banners: auth.MEMBER.id, // App Member
        };
    }

    /** Đang trong cửa sổ xuất bản? (NULL = không giới hạn đầu đó). */
    _is_live(r, now) {
        if (!r.active) return false;
        if (r.publish_from && new Date(r.publish_from) > now) return false;
        if (r.publish_to && new Date(r.publish_to) < now) return false;
        return true;
    }

    /** Số nguyên trong [min, max]; giá trị rỗng/sai kiểu → def (app không phải tự phòng thủ). */
    _clamp_int(v, min, max, def) {
        const n = Number.parseInt(v, 10);
        if (!Number.isFinite(n)) return def;
        return Math.min(max, Math.max(min, n));
    }

    /**
     * HOME — Banner đang hiển thị, theo thứ tự.
     * body {} → [{id, title, image_url, position, blur_sigma, overlay_opacity, link_type, link_value}].
     */
    async active_banners() {
        await mctx.loadAccount(this.db, this.user.id, this.context); // chỉ thành viên hợp lệ
        const now = new Date();
        const all = await this.search([['active', '=', true]], { orderBy: 'sort_order DESC, id DESC', limit: 50 });
        return (all || []).filter((r) => this._is_live(r, now)).map((r) => ({
            id: r.id,
            title: r.title,
            image_url: r.image_url || '',
            position: r.position || 'carousel', // bản ghi cũ chưa có cột → vào carousel như trước
            blur_sigma: this._clamp_int(r.blur_sigma, 0, 30, 6),
            overlay_opacity: this._clamp_int(r.overlay_opacity, 0, 100, 55),
            link_type: r.link_type || 'none',
            link_value: r.link_value || '',
        }));
    }
}

module.exports = BtMemberBanner;
