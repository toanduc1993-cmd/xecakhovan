/**
 * Phân loại tài khoản App BTNET Member đang tồn tại: account.account_type = 'member'.
 *
 * Bối cảnh: migration 1787000000001 thêm cột account_type với DEFAULT 'system' (DDL thuần —
 * không đụng dữ liệu). Các member tạo TRƯỚC migration vì vậy đang mang nhãn 'system' → vẫn
 * đăng nhập được web quản trị và vẫn lẫn trong danh sách Users. Script này sửa tại NGUỒN.
 * Member tạo MỚI không cần script: bt.member.admin.write() đã set account_type ngay lúc tạo.
 *
 * Đồng thời hợp nhất cờ buộc đổi mật khẩu về nguồn duy nhất account.force_change_password
 * (bt_member_account.must_change_password đang deprecated, sẽ contract sau ≥2 sprint).
 *
 * AN TOÀN:
 *  - Mặc định DRY-RUN (chỉ đếm + liệt kê, KHÔNG ghi). Chạy thật cần --apply.
 *  - Tiêu chí phân loại DUY NHẤT: có dòng trong bt_member_account (đúng định nghĩa "là member").
 *  - Idempotent: WHERE đã loại sẵn dòng đúng nhãn → chạy lần 2 tìm thấy 0 dòng.
 *  - CHỈ set 'system' → 'member'. KHÔNG bao giờ hạ member → system (một chiều, tránh mở lại
 *    quyền quản trị do dữ liệu link sai).
 *  - KHÔNG đụng password, role, active.
 *
 * Chạy: đăng ký sys.schedule với script path `btnet/classify-member-accounts` [--apply]
 */
const yargs = require('yargs');

/** Account là member (có link bt_member_account) nhưng còn mang nhãn 'system'. */
const SQL_MISLABELED = `
    SELECT a.id, a.username, a.name, a.account_type
    FROM account a
    JOIN bt_member_account ma ON ma.user_id = a.id
    WHERE a.account_type <> 'member'
    ORDER BY a.id`;

/** Member đang bị buộc đổi MK ở bảng cũ nhưng cờ nguồn (account) chưa bật. */
const SQL_FLAG_DRIFT = `
    SELECT a.id, a.username
    FROM account a
    JOIN bt_member_account ma ON ma.user_id = a.id
    WHERE ma.must_change_password = true
      AND (a.force_change_password IS DISTINCT FROM true)
    ORDER BY a.id`;

async function classify(db, { apply = false } = {}) {
    const pool = db.pool;
    const report = {
        mode: apply ? 'APPLY' : 'DRY-RUN',
        mislabeled: 0,
        classified: 0,
        flag_drift: 0,
        flag_synced: 0,
        samples: [],
    };

    const mislabeled = await pool.query(SQL_MISLABELED);
    report.mislabeled = mislabeled.rowCount;
    report.samples = mislabeled.rows.slice(0, 20).map((r) => ({
        id: r.id, username: r.username, name: r.name, from: r.account_type, to: 'member',
    }));

    const drift = await pool.query(SQL_FLAG_DRIFT);
    report.flag_drift = drift.rowCount;

    if (apply) {
        // Một chiều: chỉ nâng nhãn cho account CÓ link member. Không có mệnh đề nào hạ về 'system'.
        const r1 = await pool.query(`
            UPDATE account a SET account_type = 'member', updated_at = NOW()
            FROM bt_member_account ma
            WHERE ma.user_id = a.id AND a.account_type <> 'member'`);
        report.classified = r1.rowCount;

        const r2 = await pool.query(`
            UPDATE account a SET force_change_password = true, updated_at = NOW()
            FROM bt_member_account ma
            WHERE ma.user_id = a.id
              AND ma.must_change_password = true
              AND (a.force_change_password IS DISTINCT FROM true)`);
        report.flag_synced = r2.rowCount;
    }
    return report;
}

function execute(context) {
    const args = yargs(context.args || []).argv;
    const apply = args.apply === true;
    return classify(context.db, { apply })
        .then((report) => {
            context.db.log('system', `Phân loại account_type member (${report.mode})`,
                'btnet.classify-member-accounts', report);
            console.log('[classify-member-accounts]', JSON.stringify(report, null, 2));
            if (!apply) {
                console.log('[classify-member-accounts] DRY-RUN — KHÔNG ghi. Thêm --apply sau khi đã duyệt danh sách.');
            }
            return report;
        })
        .catch((err) => {
            console.error('[classify-member-accounts] FAILED:', err.message);
            throw err;
        });
}

module.exports = { execute, classify, SQL_MISLABELED, SQL_FLAG_DRIFT };
