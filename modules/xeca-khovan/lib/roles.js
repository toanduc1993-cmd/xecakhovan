/**
 * Role mặc định của module XECA Kho vận — tạo tự động trong install() mỗi lần khởi động (ADR XK-0009, SPEC §8b.4).
 * Role = bộ quyền theo bước (kv_bNN_<action>); vận hành sửa/tạo role khác trên màn Role của Lilog.
 * Idempotent: chưa có -> tạo; đã có -> chỉ BỔ SUNG quyền còn thiếu, không xoá quyền người vận hành tự thêm/bớt.
 * Không dùng ON CONFLICT: DB cũ có thể thiếu UNIQUE trên role.name.
 */
const auth = require('../auth');
const {ROLE, ACTIONS} = require('./state-machine');
const {PERMS_BY_ROLE} = require('./access');

// YCBS-03 §3.3 mục 4: Vận hành đối tác xem, xác nhận, khiếu nại bảng kê của đối tác mình (phạm vi: lib/statement-scope.js).
const OPS_3PL = [auth.VIEW.id, ...PERMS_BY_ROLE[ROLE.OPS3], auth.MANAGE_TRIP.id, auth.PRICE_PARTNER.id, auth.STATEMENT_PARTNER.id];
const OPS_XECA = [auth.VIEW.id, auth.VIEW_ALL.id, ...PERMS_BY_ROLE[ROLE.OPSX]];
const DRIVER_XECA = [auth.VIEW.id, auth.DRIVER.id, ...PERMS_BY_ROLE[ROLE.DRV_HN]];
const DRIVER_3PL = [auth.VIEW.id, auth.DRIVER.id, ...PERMS_BY_ROLE[ROLE.DRV_SN]];
const isStepPerm = g => /^kv_b\d\d_/.test(g);
// Quản trị: tài khoản, vai trò, kho, mẫu in, cài đặt, bảng giá, lịch ngày lễ, phiên bản app — KHÔNG thao tác nghiệp vụ (YCBS-01 §8.2).
const ADMIN = Object.values(auth).map(p => p.id).filter(id => !isStepPerm(id) && id !== auth.DRIVER.id && id !== auth.INGEST.id
    && id !== auth.BILLING.id && id !== auth.STATEMENT_BTCOM.id && id !== auth.STATEMENT_PARTNER.id);
// Quyền của nghiệp vụ giai đoạn 2 (D02) — gỡ khỏi role mặc định.
const PHASE2_PERMS = Object.values(ACTIONS).filter(d => d.phase === 2).map(d => auth.stepPermId(d));

const DEFAULT_ROLES = [
    {name: 'XECA - Vận hành XECA', grants: OPS_XECA},
    {name: 'XECA - Vận hành đối tác', grants: OPS_3PL},
    {name: 'XECA - Tài xế XECA', grants: DRIVER_XECA},
    // Tài xế của đối tác trung chuyển (Sao Nghệ, Văn Minh…) — ADR XK-0006. Đổi tên từ role cũ, giữ người đang gán.
    {name: 'XECA - Tài xế đối tác', renamedFrom: ['XECA - Tài xế Sao Nghệ'], grants: DRIVER_3PL},
    {name: 'XECA - Lilog BTCOM', grants: [auth.VIEW.id, auth.INGEST.id]},
    // YCBS-01 §8.2 — vai trò mới.
    {name: 'XECA - Vận hành BTCOM', grants: [auth.VIEW.id, auth.PRICE_BTCOM.id]},
    {name: 'XECA - BTCOM xem', grants: [auth.VIEW.id, auth.PRICE_BTCOM.id, auth.STATEMENT_BTCOM.id]},
    {name: 'XECA - Đối soát', grants: [auth.VIEW.id, auth.VIEW_ALL.id, auth.PRICE_BTCOM.id, auth.PRICE_PARTNER.id, auth.BILLING.id]},
    {name: 'XECA - Hỗ trợ', grants: [auth.VIEW.id, auth.VIEW_ALL.id, auth.MANAGE.id, auth.SUPPORT.id], noSteps: true},
    {name: 'XECA - Đối tác xem', grants: [auth.VIEW.id, auth.PRICE_PARTNER.id, auth.STATEMENT_PARTNER.id]},
    {name: 'XECA - Quản trị', grants: ADMIN, noSteps: true},
];

/**
 * Quyền cũ (trước ADR XK-0009) -> quyền mới. kv_driver và kv_view giữ nguyên id nên không có ở đây.
 * kv_manage cũ gồm cả hai nhóm vận hành: giữ kv_manage (nay chỉ là quản trị cấu hình) + bổ sung quyền vận hành.
 */
const LEGACY_GRANTS = {
    kv_ops_xeca: OPS_XECA,
    kv_ops_3pl: OPS_3PL,
    kv_driver_xeca: DRIVER_XECA,
    kv_driver_3pl: DRIVER_3PL,
    kv_integration: [auth.INGEST.id],
    kv_manage: [auth.MANAGE.id, ...OPS_XECA, ...OPS_3PL],
    // b17 "Đã in phiếu giao" đổi thành in phiếu xuất kho 03 liên (YCBS-01 §5.7).
    kv_b17_mark_printed: ['kv_b17_print_px'],
};
// Id không còn định nghĩa — gỡ khỏi role sau khi đã bổ sung quyền mới.
const REMOVED_IDS = ['kv_ops_xeca', 'kv_ops_3pl', 'kv_driver_xeca', 'kv_driver_3pl', 'kv_integration', 'kv_b17_mark_printed'];

// Role cũ (trước khi tách 2 loại tài xế): chỉ có kv_driver -> không còn thao tác được bước nào.
// KHÔNG tự xoá/đổi (có thể đang gán cho người dùng) — install() cảnh báo để vận hành chuyển sang role mới.
const LEGACY_ROLES = ['XECA - Tài xế'];

function parseGrants(current){
    return String(current || '').split(',').map(s => s.trim()).filter(Boolean);
}

function mergeGrants(current, add){
    const list = parseGrants(current);
    for (const g of add){
        if (!list.includes(g)) list.push(g);
    }
    return list.join(',');
}

/** Quyền sau khi chuyển quyền cũ: bổ sung quyền mới tương ứng, gỡ id cũ. Không có quyền cũ thì trả nguyên. */
function convertLegacy(current){
    const list = parseGrants(current);
    // kv_manage vẫn là quyền hợp lệ (quản trị cấu hình): chỉ coi là quyền cũ khi role chưa có quyền bước nào — tức chưa từng
    // chuyển. Không thì vận hành bớt quyền bước khỏi role có kv_manage sẽ bị thêm lại mỗi lần khởi động.
    const migrated = list.some(g => /^kv_b\d\d_/.test(g));
    const legacy = list.filter(g => LEGACY_GRANTS[g] && !(g === auth.MANAGE.id && migrated));
    if (!legacy.length) return list.join(',');
    let out = list.join(',');
    for (const g of legacy) out = mergeGrants(out, LEGACY_GRANTS[g]);
    return parseGrants(out).filter(g => !REMOVED_IDS.includes(g)).join(',');
}

/**
 * Chuyển quyền cũ trên MỌI role (kể cả role vận hành tự tạo) — idempotent (SPEC §8b.5).
 * @returns [{name, from, to}] các role đã đổi
 */
async function migrateLegacyGrants(pool){
    const ids = Object.keys(LEGACY_GRANTS);
    const like = ids.map((_, i) => `(',' || replace(COALESCE(granted, ''), ' ', '') || ',') LIKE $${i + 1}`).join(' OR ');
    const rs = await pool.query(`SELECT id, name, granted FROM role WHERE ${like}`, ids.map(id => `%,${id},%`));
    const changed = [];
    for (const r of rs.rows){
        const to = convertLegacy(r.granted);
        // kv_manage được giữ nên role chỉ có kv_manage + đã đủ quyền thì không đổi gì (chạy lại lần 2).
        if (to === parseGrants(r.granted).join(',')) continue;
        await pool.query('UPDATE role SET granted = $2, updated_at = NOW() WHERE id = $1', [r.id, to]);
        changed.push({name: r.name, from: r.granted, to});
    }
    return changed;
}

/** @returns [{name, status: 'create'|'rename'|'update'|'exists'}] */
async function ensureRoles(pool, roles = DEFAULT_ROLES){
    const result = [];
    for (const r of roles){
        let cur = (await pool.query('SELECT id, granted FROM role WHERE name = $1 ORDER BY id LIMIT 1', [r.name])).rows[0];
        if (!cur && r.renamedFrom){
            // Đổi tên role cũ thay vì tạo role mới: tài khoản đang gán giữ nguyên quyền.
            const old = (await pool.query('SELECT id, granted FROM role WHERE name = ANY($1) ORDER BY id LIMIT 1', [r.renamedFrom])).rows[0];
            if (old){
                await pool.query('UPDATE role SET name = $2, updated_at = NOW() WHERE id = $1', [old.id, r.name]);
                result.push({name: r.name, status: 'rename'});
                cur = old;
            }
        }
        if (!cur){
            await pool.query('INSERT INTO role (name, granted, created_at, updated_at) VALUES ($1, $2, NOW(), NOW())',
                [r.name, r.grants.join(',')]);
            result.push({name: r.name, status: 'create'});
            continue;
        }
        let merged = mergeGrants(cur.granted, r.grants);
        // Quản trị / Hỗ trợ không có quyền bước (D06, YCBS-01 §8.1); nghiệp vụ giai đoạn 2 không nằm trong role mặc định.
        merged = parseGrants(merged).filter(g => !(r.noSteps && isStepPerm(g)) && !PHASE2_PERMS.includes(g)).join(',');
        if (merged !== (cur.granted || '')){
            await pool.query('UPDATE role SET granted = $2, updated_at = NOW() WHERE id = $1', [cur.id, merged]);
            result.push({name: r.name, status: 'update'});
        } else {
            result.push({name: r.name, status: 'exists'});
        }
    }
    return result;
}

/** Role cũ còn đang được gán cho người dùng: [{name, users}] */
async function legacyRolesInUse(pool){
    const rs = await pool.query(
        `SELECT r.name, count(ar.user_id)::int AS users FROM role r JOIN account_role ar ON ar.role_id = r.id
         WHERE r.name = ANY($1) GROUP BY r.name`, [LEGACY_ROLES]);
    return rs.rows;
}

module.exports = {DEFAULT_ROLES, LEGACY_ROLES, LEGACY_GRANTS, PHASE2_PERMS, ensureRoles, mergeGrants, convertLegacy, migrateLegacyGrants, legacyRolesInUse};
