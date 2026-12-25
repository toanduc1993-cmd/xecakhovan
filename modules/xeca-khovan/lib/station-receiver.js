/**
 * Người nhận tại bến = tài xế đối tác được gán (anh Toàn quyết 25/12/2026, ycbs03.4 / ứng dụng 1.3.0). Nguồn duy nhất là hồ sơ tài xế:
 * res_party.name và res_party.mobile — không nhập tay từng đơn nữa.
 *  - b3 confirm / reassign_sn: máy chủ tự ghi receiver_name / receiver_phone từ hồ sơ sn_driver, cùng giao dịch (lib/transition.js).
 *  - b6 accept_hn: đơn thiếu người nhận thì lấy từ hồ sơ; hồ sơ chưa có số mới chặn.
 *  - Hồ sơ đổi (khai số ở đây, hoặc sửa ở màn Parties ngoài mô-đun): cập nhật đơn chặng 1 đang gán tài xế đó, chưa bàn giao tại bến.
 * Cách này THAY phần người nhận tại bến của Gói D (đợt 3) — ghép đợt 3 sau không làm ngược lại.
 * Không ghi số điện thoại vào nhật ký: lịch sử khai số chỉ giữ số đã che.
 */
const contact = require('./contact');
const {KvError, CODES} = require('./errors');
const {hubsOfParty} = require('./hubs');

// Đơn chặng 1 "chưa bàn giao tại bến": từ lúc đối tác xác nhận tới trước bước 9 nhận tại bến.
const PRE_HANDOVER = ['confirmed', 'scheduled', 'hn_assigned', 'hn_accepted', 'picked_up', 'awaiting_handover'];

const nameOf = p => String((p && p.name) || '').trim();

/** Số trong hồ sơ đã chuẩn hoá nếu hợp lệ (contact.normalizePhone / phoneProblem), không thì ''. */
function validPhone(raw){
    const v = String(raw || '').trim();
    if (!v || contact.phoneProblem(v)) return '';
    return contact.normalizePhone(v);
}

/** Hồ sơ tài xế [party]: {party, name, phone ('' = chưa có / sai định dạng), has_mobile} hoặc null. */
async function profile(db, party){
    if (!party) return null;
    const rs = await db.query('SELECT id, name, mobile FROM res_party WHERE id = $1', [party]);
    if (!rs.rowCount) return null;
    const r = rs.rows[0];
    return {party: r.id, name: nameOf(r), phone: validPhone(r.mobile), has_mobile: !!String(r.mobile || '').trim()};
}

const driverLabel = p => nameOf(p) || 'đối tác';
/** Câu từ chối b3 khi tài xế chưa có số (web hiện ô khai số ngay dưới). */
const missingPhoneText = p => `Tài xế ${driverLabel(p)} chưa có số điện thoại. Khai số cho tài xế này trước (chỉ khai một lần).`;
/** Câu từ chối b6 (ứng dụng tài xế XECA hiện nguyên câu). */
const acceptMissingText = p => `Tài xế ${driverLabel(p)} chưa có số điện thoại — báo vận hành đối tác khai số.`;

/** "0912345678" -> "091*****78" (lịch sử khai số, không lộ số). */
function mask(phone){
    const p = String(phone || '');
    if (!p) return '';
    if (p.length <= 5) return '*'.repeat(p.length);
    return p.slice(0, 3) + '*'.repeat(p.length - 5) + p.slice(-2);
}

/** Cập nhật người nhận của các đơn chặng 1 đang gán [party], chưa bàn giao tại bến. Không đổi version (không làm lỡ thao tác đang mở). */
async function refreshDriver(db, party){
    const p = await profile(db, party);
    if (!p || !p.phone) return 0;
    const rs = await db.query(
        `UPDATE kv_request SET receiver_name = $2, receiver_phone = $3, receiver_changed_at = NOW(), updated_at = NOW()
         WHERE leg = 1 AND sn_driver = $1 AND status = ANY($4)
           AND (receiver_name IS DISTINCT FROM $2 OR receiver_phone IS DISTINCT FROM $3)`,
        [party, p.name || null, p.phone, PRE_HANDOVER]);
    return rs.rowCount;
}

/**
 * Lấy lại người nhận cho MỘT đơn [id] từ hồ sơ (mở chi tiết): hồ sơ có thể bị sửa ở màn Parties ngoài mô-đun.
 * Đọc thẳng hàng trong CSDL (bản đã lọc cho người xem có thể không còn số). Trả {receiver_name} khi vừa cập nhật, null khi không đổi.
 */
async function refreshRequest(db, id){
    const rs = await db.query('SELECT id, leg, status, sn_driver, receiver_name, receiver_phone FROM kv_request WHERE id = $1', [id]);
    const req = rs.rows[0];
    if (!req || Number(req.leg) !== 1 || !req.sn_driver || !PRE_HANDOVER.includes(req.status)) return null;
    const p = await profile(db, req.sn_driver);
    if (!p || !p.phone) return null;
    const name = p.name || null;
    if (req.receiver_name === name && req.receiver_phone === p.phone) return null;
    await db.query(
        'UPDATE kv_request SET receiver_name = $2, receiver_phone = $3, receiver_changed_at = NOW(), updated_at = NOW() WHERE id = $1',
        [req.id, name, p.phone]);
    return {receiver_name: name};
}

/**
 * Khai / sửa số điện thoại tài xế đối tác (lưu res_party.mobile) — kiểm quyền ở máy chủ, không chỉ ẩn nút:
 *  - Quản trị XECA (kv_manage): khai và sửa được mọi tài xế.
 *  - Vận hành đối tác (quyền b3 xác nhận): chỉ khi số đang TRỐNG và chỉ với tài xế thuộc kho trung chuyển của mình.
 * Cùng giao dịch: cập nhật người nhận của các đơn chặng 1 đang gán tài xế đó, chưa bàn giao tại bến.
 * Trả {party, name, phone, updated_requests, log} — log (ai, trước / sau đã che số) để nơi gọi ghi lịch sử.
 * @param {{connect: Function}} pool
 * @param {{isAdmin: boolean, isPartnerOps: boolean, partyId: number|null}} who
 */
async function declarePhone(pool, who, party, rawPhone){
    const pid = Number(party);
    if (!Number.isInteger(pid) || pid <= 0) throw new KvError(CODES.VALIDATION, 'Chưa chọn tài xế');
    const raw = String(rawPhone == null ? '' : rawPhone).trim();
    if (!raw) throw new KvError(CODES.VALIDATION, 'Nhập số điện thoại tài xế');
    const problem = contact.phoneProblem(raw);
    if (problem) throw new KvError(CODES.VALIDATION, `Số điện thoại tài xế ${problem}`);
    const phone = contact.normalizePhone(raw);
    if (!who.isAdmin && !who.isPartnerOps){
        throw new KvError(CODES.FORBIDDEN_ROLE, 'Chỉ Quản trị XECA hoặc vận hành đối tác được khai số điện thoại tài xế');
    }
    const client = await pool.connect();
    let before, name, updated;
    try {
        await client.query('BEGIN');
        const rs = await client.query('SELECT id, name, mobile FROM res_party WHERE id = $1 FOR UPDATE', [pid]);
        if (!rs.rowCount) throw new KvError(CODES.NOT_FOUND, 'Không có tài xế này');
        name = nameOf(rs.rows[0]);
        before = String(rs.rows[0].mobile || '').trim();
        const isDriver = (await client.query('SELECT 1 FROM tp_driver WHERE id = $1', [pid])).rowCount > 0;
        if (!isDriver) throw new KvError(CODES.VALIDATION, `${name || 'Người này'} không phải tài xế`);
        if (!who.isAdmin){
            const mine = await hubsOfParty(client, who.partyId);
            const inMine = mine.length && (await client.query(
                'SELECT 1 FROM kv_hub_user WHERE party = $1 AND hub = ANY($2::uuid[]) LIMIT 1', [pid, mine])).rowCount > 0;
            if (!inMine) throw new KvError(CODES.FORBIDDEN_ROLE, `Tài xế ${name} không thuộc kho trung chuyển của bạn — không khai số được`);
            if (before) throw new KvError(CODES.FORBIDDEN_ROLE, `Tài xế ${name} đã có số điện thoại. Muốn sửa số, báo Quản trị XECA.`);
        }
        await client.query('UPDATE res_party SET mobile = $2, updated_at = NOW() WHERE id = $1', [pid, phone]);
        updated = await refreshDriver(client, pid);
        await client.query('COMMIT');
    } catch (e){
        await client.query('ROLLBACK');
        throw e;
    } finally {
        client.release();
    }
    const log = {party: pid, before: mask(contact.normalizePhone(before)), after: mask(phone), updated_requests: updated,
        by_admin: !!who.isAdmin};
    return {party: pid, name, phone, updated_requests: updated, log};
}

module.exports = {PRE_HANDOVER, validPhone, profile, missingPhoneText, acceptMissingText, mask, refreshDriver, refreshRequest,
    declarePhone};
