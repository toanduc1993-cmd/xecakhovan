/**
 * member_context — Phân giải NGỮ CẢNH thành viên cho App BTNET Member (ADR-0001, ADR-0002).
 *
 * Đây là ĐIỂM CHỐT isolation + phân giải giá/owner: mọi model bt.member.* gọi resolver này để
 * biết customer_id / nhóm / khu vực đang chọn của user đăng nhập — client TUYỆT ĐỐI không được
 * truyền customer. Không có bt_member_account → không phải member → ném lỗi (không lộ dữ liệu).
 *
 * Logic thuần, tách riêng để test được (không phụ thuộc req/res).
 */

/** Bản ghi liên kết account(user) ↔ wh.customer. Ném lỗi rõ nếu user không phải thành viên. */
async function loadAccount(db, userId, context) {
    const Account = db.getModel('bt.member.account', context);
    const acc = await Account.first([['user_id', '=', userId]]);
    if (!acc) throw new Error('Tài khoản không phải thành viên BTNET hoặc chưa được liên kết khách hàng');
    return acc;
}

/**
 * Danh sách khu vực (bt_region) mà thành viên được phép xem/mua (nhiều-nhiều qua bt_member_region).
 * → [{ id, code, name }]
 */
async function memberRegions(db, customerId, context) {
    const MemberRegion = db.getModel('bt.member.region', context);
    const Region = db.getModel('bt.region', context);
    const links = await MemberRegion.search([['customer_id', '=', customerId]], { orderBy: 'region_id ASC' });
    if (!links.length) return [];
    const ids = links.map((l) => l.region_id);
    const regions = await Region.search([['id', 'IN', ids], ['status', '=', 'active']], { orderBy: 'name ASC' });
    // Giữ storer_id/warehouse_id để resolvePricing khỏi query bt_region lần nữa (tối ưu tốc độ).
    return regions.map((r) => ({ id: r.id, code: r.code, name: r.name, storer_id: r.storer_id, warehouse_id: r.warehouse_id }));
}

/**
 * Phân giải khu vực ĐANG CHỌN: current_region_id nếu hợp lệ & còn thuộc member, ngược lại lấy khu
 * vực đầu tiên member được gán. Trả null nếu member chưa được gán khu vực nào.
 */
async function resolveActiveRegion(db, acc, context) {
    const regions = await memberRegions(db, acc.customer_id, context);
    if (!regions.length) return { region: null, regions };
    let region = null;
    if (acc.current_region_id) region = regions.find((r) => r.id === acc.current_region_id) || null;
    if (!region) region = regions[0];
    return { region, regions };
}

/**
 * Bảng giá (sale_price) + owner (storer) áp cho (khu vực đang chọn × nhóm của member), đang hiệu lực.
 * KHÔNG cấu hình → ném lỗi rõ (App hiện "khu vực/nhóm chưa có bảng giá"), tuyệt đối không đoán giá.
 * → { sale_price_id, owner_id, warehouse_id }
 */
async function resolvePricing(db, acc, region, context) {
    if (!region) throw new Error('Thành viên chưa được gán khu vực — liên hệ nhân viên phụ trách');
    if (!acc.group_id) throw new Error('Thành viên chưa được gán nhóm — liên hệ nhân viên phụ trách');

    // storer/warehouse ưu tiên lấy từ region đã nạp (memberRegions); fallback query nếu thiếu.
    let ownerId = region.storer_id;
    let warehouseId = region.warehouse_id;
    if (ownerId === undefined) {
        const regionRow = await db.getModel('bt.region', context).findById(region.id);
        ownerId = regionRow ? regionRow.storer_id : null;
        warehouseId = regionRow ? regionRow.warehouse_id : null;
    }

    const GroupPrice = db.getModel('bt.region.group.price', context);
    const now = new Date();
    // Dòng giá khớp (region, group) đang hiệu lực: from_date <= now < to_date (to_date null = vô hạn).
    const rows = await GroupPrice.search([
        ['region_id', '=', region.id],
        ['group_id', '=', acc.group_id],
        ['from_date', '<=', now],
    ], { orderBy: 'from_date DESC' });
    const effective = rows.find((r) => r.to_date == null || new Date(r.to_date) > now);
    if (!effective) {
        // Chẩn đoán: log region/group/now để soi vì sao không khớp (thiếu dòng giá / sai group / from_date tương lai).
        if (db.app && db.app.logger) {
            db.app.logger.warn({
                customer_id: acc.customer_id, region_id: region.id, group_id: acc.group_id,
                now: now.toISOString(), price_rows_for_region_group: rows.length,
            }, 'member resolvePricing: no effective price');
        }
        throw new Error(`Khu vực "${region.name}" (nhóm #${acc.group_id}) chưa có bảng giá hiệu lực — kiểm tra "Bảng giá KV×Nhóm"`);
    }
    return { sale_price_id: effective.sale_price_id, owner_id: ownerId, warehouse_id: warehouseId };
}

/**
 * Ngữ cảnh ĐẦY ĐỦ cho các thao tác đọc/ghi cần giá: dùng cho catalog/cart/order.
 * → { customer_id, group_id, region, regions, sale_price_id, owner_id, warehouse_id }
 */
async function fullContext(db, user, context) {
    const acc = await loadAccount(db, user.id, context);
    const { region, regions } = await resolveActiveRegion(db, acc, context);
    const pricing = await resolvePricing(db, acc, region, context);
    return {
        customer_id: acc.customer_id,
        group_id: acc.group_id,
        region,
        regions,
        sale_price_id: pricing.sale_price_id,
        owner_id: pricing.owner_id,
        warehouse_id: pricing.warehouse_id,
    };
}

module.exports = { loadAccount, memberRegions, resolveActiveRegion, resolvePricing, fullContext };
