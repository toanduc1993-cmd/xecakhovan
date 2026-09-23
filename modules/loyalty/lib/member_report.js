/**
 * Báo cáo "Điểm tích lũy khách hàng" — 1 dòng / khách hàng của MỘT chủ hàng, theo MỘT
 * loại điểm tiêu dùng, so sánh 2 mốc: ngay trước kỳ và hết kỳ.
 *
 * Vì sao không dùng vw_loyalty_member_points: view đó chỉ có số TẠI HIỆN TẠI. Báo cáo này
 * cần số tại mốc quá khứ (31/07 và 31/08 của kỳ đang xem) nên phải tổng hợp lại từ sổ cái
 * loyalty_point_transaction — sổ cái bất biến nên tua ngược được, `remaining` thì không
 * (nó là trạng thái hiện tại, không có lịch sử).
 *
 * Ba chỉ số tại mỗi mốc T:
 *  - khả dụng  = SUM(points đến T) − phần đã cộng nhưng tới T chưa tới ngày hiệu lực.
 *                Điểm hết hạn đã nằm trong sổ cái dưới dạng bút toán `expiry_deduct` của job
 *                quét, nên KHÔNG trừ thêm ở đây (trừ 2 lần). Hệ quả: nếu job chưa chạy cho
 *                phần vừa hết hạn thì số này nhỉnh hơn màn Thành viên đúng bằng phần đó.
 *  - xét hạng  = YTD earned của loại điểm xét hạng ghép cặp — ĐÚNG cơ sở mà
 *                ledger.recompute_tier so với loyalty_tier.min_points (xem tier_reconstruct).
 *  - năm       = YTD earned của chính loại điểm tiêu dùng.
 * YTD reset mỗi đầu năm → mốc trước kỳ và mốc hết kỳ có thể rơi vào 2 năm khác nhau, khi đó
 * cột "năm" tụt xuống là đúng nghiệp vụ, không phải lỗi.
 */

const { EARN_REASONS } = require('./tier_reconstruct');

/** Đơn được tính là "đã mua": từ Đã xác nhận trở lên, bỏ đơn Hủy. */
const ORDER_MIN_STATUS = 20;
const ORDER_CANCELED_STATUS = 90;

const DEFAULT_MIN_DAYS = 60;
const DEFAULT_MIN_POINTS = 100;
const MAX_ROWS = 50000;

function bad(message) {
    const e = new Error(message);
    e.code = 400;
    return e;
}

/** 'YYYY-MM-DD' → Date lúc 00:00 giờ địa phương (app ép TZ=Asia/Ho_Chi_Minh ở app.js). */
function day_start(value, label) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw bad(`${label} không hợp lệ (cần dạng YYYY-MM-DD)`);
    }
    const [y, m, d] = value.split('-').map(Number);
    const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
    if (Number.isNaN(dt.getTime()) || dt.getMonth() !== m - 1 || dt.getDate() !== d) {
        throw bad(`${label} không hợp lệ`);
    }
    return dt;
}

function add_days(date, n) {
    const d = new Date(date.getTime());
    d.setDate(d.getDate() + n);
    return d;
}

function year_start(date) {
    return new Date(date.getFullYear(), 0, 1, 0, 0, 0, 0);
}

function to_num(v) {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
}

function int_or_null(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
}

/**
 * Các cột số được cộng ở dòng tổng — đúng 8 cột điểm trên mẫu.
 * Dùng chung cho tính totals và cho file Excel nên khai báo một chỗ.
 */
const TOTAL_FIELDS = [
    'available_before', 'rank_before', 'year_before',
    'earned_in', 'spent_in',
    'available_after', 'rank_after', 'year_after',
];

/**
 * @param {object} db  db instance (có .getModel / .pool)
 * @param {object} opts
 * @param {number} opts.owner        chủ hàng (bắt buộc — báo cáo của 1 chủ hàng)
 * @param {number} opts.point_type   loại điểm TIÊU DÙNG (bắt buộc)
 * @param {string} opts.from         ngày đầu kỳ 'YYYY-MM-DD'
 * @param {string} opts.to           ngày cuối kỳ 'YYYY-MM-DD'
 * @param {number} [opts.min_days]   ngưỡng số ngày kích hoạt để "đủ ĐK tiêu điểm"
 * @param {number} [opts.min_points] ngưỡng điểm khả dụng để "đủ ĐK tiêu điểm"
 * @param {number} [opts.limit]      trần số dòng
 */
async function build(db, opts = {}) {
    const owner = int_or_null(opts.owner);
    const point_type = int_or_null(opts.point_type);
    if (!owner) throw bad('Chưa chọn chủ hàng');
    if (!point_type) throw bad('Chưa chọn loại điểm');

    const t0 = day_start(opts.from, 'Từ ngày');          // 00:00 ngày đầu kỳ = hết ngày trước kỳ
    const to_day = day_start(opts.to, 'Đến ngày');
    if (to_day < t0) throw bad('"Đến ngày" phải sau "Từ ngày"');
    const t1 = add_days(to_day, 1);                       // 00:00 ngày kế tiếp = hết ngày cuối kỳ

    const min_days = Number.isFinite(Number(opts.min_days)) ? Number(opts.min_days) : DEFAULT_MIN_DAYS;
    const min_points = Number.isFinite(Number(opts.min_points)) ? Number(opts.min_points) : DEFAULT_MIN_POINTS;
    const limit = Math.min(int_or_null(opts.limit) || MAX_ROWS, MAX_ROWS);

    const pool = db.pool;

    const pt = (await pool.query({
        text: `SELECT id, owner, code, name, kind FROM loyalty_point_type WHERE id = $1`,
        values: [point_type],
    })).rows[0];
    if (!pt) throw bad('Loại điểm không tồn tại');
    if (pt.kind === 'rank') {
        throw bad('Chọn loại điểm TIÊU DÙNG — điểm xét hạng đã nằm ở cột riêng của báo cáo');
    }
    if (pt.owner !== null && Number(pt.owner) !== owner) {
        throw bad('Loại điểm không thuộc chủ hàng đang chọn');
    }

    // Loại điểm xét hạng ghép cặp qua FK rank_of (model chặn sẵn: cùng chủ hàng với loại tiêu dùng).
    const rank_pt = (await pool.query({
        text: `SELECT id, name FROM loyalty_point_type WHERE kind = 'rank' AND rank_of = $1 ORDER BY id LIMIT 1`,
        values: [point_type],
    })).rows[0] || null;

    // Điểm GLOBAL (point_type.owner IS NULL) thuộc về KHÁCH HÀNG chứ không theo chủ hàng —
    // ledger khoá FEFO/available theo customer. Khoá tổng hợp sai ở đây thì số lệch hẳn với
    // màn Thành viên, nên bám đúng quy tắc của vw_loyalty_member_points.
    const key_col = pt.owner === null ? 'customer' : 'member';

    const storer = (await pool.query({
        text: 'SELECT id, code, name FROM wh_storer WHERE id = $1',
        values: [owner],
    })).rows[0];

    const values = [
        point_type,                 // $1
        t0,                         // $2
        t1,                         // $3
        year_start(add_days(t0, -1)), // $4 đầu năm của mốc TRƯỚC kỳ
        year_start(to_day),         // $5 đầu năm của mốc HẾT kỳ
        EARN_REASONS,               // $6
        rank_pt ? rank_pt.id : null, // $7
        owner,                      // $8
        opts.to,                    // $9 ngày cuối kỳ (date) — mốc đếm số ngày
        limit + 1,                  // $10 lấy dư 1 dòng để biết có bị cắt không
    ];

    const sql = `
        WITH agg AS (
            SELECT t.${key_col} AS k,
                COALESCE(SUM(t.points) FILTER (WHERE t.created_at < $2), 0)                                           AS bal_before,
                COALESCE(SUM(t.points) FILTER (WHERE t.points > 0 AND t.created_at < $2 AND t.matures_at >= $2), 0)    AS immature_before,
                COALESCE(SUM(t.points) FILTER (WHERE t.reason = ANY($6) AND t.created_at >= $4 AND t.created_at < $2), 0) AS ytd_before,
                COALESCE(SUM(t.points) FILTER (WHERE t.points > 0 AND t.created_at >= $2 AND t.created_at < $3), 0)    AS earned_in,
                COALESCE(SUM(-t.points) FILTER (WHERE t.points < 0 AND t.created_at >= $2 AND t.created_at < $3), 0)   AS spent_in,
                COALESCE(SUM(t.points) FILTER (WHERE t.created_at < $3), 0)                                           AS bal_after,
                COALESCE(SUM(t.points) FILTER (WHERE t.points > 0 AND t.created_at < $3 AND t.matures_at >= $3), 0)    AS immature_after,
                COALESCE(SUM(t.points) FILTER (WHERE t.reason = ANY($6) AND t.created_at >= $5 AND t.created_at < $3), 0) AS ytd_after
              FROM loyalty_point_transaction t
             WHERE t.point_type = $1 AND t.created_at < $3
             GROUP BY t.${key_col}
        ),
        rank_agg AS (
            SELECT t.${key_col} AS k,
                COALESCE(SUM(t.points) FILTER (WHERE t.reason = ANY($6) AND t.created_at >= $4 AND t.created_at < $2), 0) AS ytd_before,
                COALESCE(SUM(t.points) FILTER (WHERE t.reason = ANY($6) AND t.created_at >= $5 AND t.created_at < $3), 0) AS ytd_after
              FROM loyalty_point_transaction t
             WHERE $7::int IS NOT NULL AND t.point_type = $7 AND t.created_at < $3
             GROUP BY t.${key_col}
        ),
        orders AS (
            SELECT o.customer, MIN(o.created_at) AS first_at, MAX(o.created_at) AS last_at
              FROM sale_order o
             WHERE o.owner = $8 AND o.status >= ${ORDER_MIN_STATUS} AND o.status <> ${ORDER_CANCELED_STATUS}
               AND o.created_at < $3
             GROUP BY o.customer
        ),
        primary_group AS (
            SELECT cgm.customer, g.name AS group_name,
                   ROW_NUMBER() OVER (PARTITION BY cgm.customer ORDER BY g.id) AS rn
              FROM sale_customer_group_member cgm
              JOIN sale_customer_group g ON g.id = cgm.customer_group
        )
        SELECT
            lm.id                                                            AS member,
            c.id                                                             AS customer,
            c.code                                                           AS customer_code,
            c.name                                                           AS customer_name,
            c.contact_number                                                 AS phone,
            (COALESCE(a.bal_before, 0) - COALESCE(a.immature_before, 0))     AS available_before,
            GREATEST(0, COALESCE(ra.ytd_before, 0))                          AS rank_before,
            GREATEST(0, COALESCE(a.ytd_before, 0))                           AS year_before,
            COALESCE(a.earned_in, 0)                                         AS earned_in,
            COALESCE(a.spent_in, 0)                                          AS spent_in,
            (COALESCE(a.bal_after, 0) - COALESCE(a.immature_after, 0))       AS available_after,
            GREATEST(0, COALESCE(ra.ytd_after, 0))                           AS rank_after,
            GREATEST(0, COALESCE(a.ytd_after, 0))                            AS year_after,
            o.first_at                                                       AS first_order_at,
            o.last_at                                                        AS last_order_at,
            CASE WHEN o.first_at IS NULL THEN NULL ELSE ($9::date - o.first_at::date) END AS days_active,
            CASE WHEN o.last_at  IS NULL THEN NULL ELSE ($9::date - o.last_at::date)  END AS days_idle,
            pg.group_name                                                    AS group_name,
            tr.name                                                          AS tier_name
          FROM loyalty_member lm
          JOIN wh_customer c ON c.id = lm.customer
     LEFT JOIN agg a  ON a.k  = ${key_col === 'customer' ? 'lm.customer' : 'lm.id'}
     LEFT JOIN rank_agg ra ON ra.k = ${key_col === 'customer' ? 'lm.customer' : 'lm.id'}
     LEFT JOIN orders o ON o.customer = lm.customer
     LEFT JOIN primary_group pg ON pg.customer = lm.customer AND pg.rn = 1
     LEFT JOIN loyalty_member_tier mt ON mt.member = lm.id AND mt.point_type = $7
     LEFT JOIN loyalty_tier tr ON tr.id = mt.tier
         WHERE lm.owner = $8
      ORDER BY c.code ASC
         LIMIT $10
    `;

    const raw = (await pool.query({ text: sql, values })).rows;
    const truncated = raw.length > limit;
    const rows = raw.slice(0, limit).map((r, i) => {
        const row = {
            index: i + 1,
            member: r.member,
            customer: r.customer,
            customer_code: r.customer_code || '',
            customer_name: r.customer_name || '',
            phone: r.phone || '',
            first_order_at: r.first_order_at || null,
            last_order_at: r.last_order_at || null,
            days_active: r.days_active === null ? null : Number(r.days_active),
            days_idle: r.days_idle === null ? null : Number(r.days_idle),
            group_name: r.group_name || '',
            tier_name: r.tier_name || '',
        };
        for (const f of TOTAL_FIELDS) {
            row[f] = to_num(r[f]);
        }
        // "Đủ ĐK tiêu điểm": tính trên số CUỐI KỲ và tuổi tính từ NGÀY MUA ĐẦU TIÊN
        // (đúng nhãn cột trên mẫu). Chưa từng mua → chưa kích hoạt → không đủ.
        row.eligible = row.days_active !== null
            && row.days_active > min_days
            && row.available_after > min_points;
        return row;
    });

    const totals = {};
    for (const f of TOTAL_FIELDS) {
        totals[f] = rows.reduce((s, r) => s + r[f], 0);
    }

    return {
        rows,
        totals,
        meta: {
            owner,
            owner_name: storer ? storer.name : '',
            point_type,
            point_type_name: pt.name,
            rank_point_type: rank_pt ? rank_pt.id : null,
            rank_point_type_name: rank_pt ? rank_pt.name : '',
            from: opts.from,
            to: opts.to,
            // Mốc hiển thị trên đầu các cột: "đến <before_date>" và "đến <to>".
            before_date: iso_date(add_days(t0, -1)),
            min_days,
            min_points,
            count: rows.length,
            truncated,
            limit,
        },
    };
}

function iso_date(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

module.exports = {
    build,
    TOTAL_FIELDS,
    DEFAULT_MIN_DAYS,
    DEFAULT_MIN_POINTS,
    MAX_ROWS,
    ORDER_MIN_STATUS,
    ORDER_CANCELED_STATUS,
    // export cho test
    _internals: { day_start, add_days, year_start, iso_date },
};
