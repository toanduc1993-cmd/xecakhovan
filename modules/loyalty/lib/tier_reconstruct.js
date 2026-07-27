/**
 * Tái dựng lịch sử thăng hạng từ SỔ CÁI điểm bất biến (loyalty_point_transaction).
 *
 * Vì sao cần: lịch sử hạng (loyalty_member_tier_history) là bảng phụ ghi-tại-thời-điểm
 * trong recompute_tier. Nếu lúc chuyển hạng bản deploy chưa ghi được history thì sự kiện
 * mất vĩnh viễn. Sổ cái điểm thì bất biến & đầy đủ → có thể suy lại tiến trình hạng.
 *
 * Khớp ĐÚNG logic xét hạng của lib/ledger.js#recompute_tier:
 *   - ranking = ytd_earned: SUM(points) các reason ('program_award','manual_adjust','return_deduct')
 *     trong NĂM hiện tại (reset mỗi đầu năm), khoá theo customer nếu điểm global, ngược lại theo member.
 *   - tier = hạng có min_points lớn nhất mà <= ranking (owner = member.owner, cùng point_type).
 *
 * Trả về danh sách sự kiện {member, point_type, old_tier, new_tier, changed_at} theo thời gian.
 * KHÔNG ghi gì — chỉ đọc & tính toán.
 */

const EARN_REASONS = ['program_award', 'manual_adjust', 'return_deduct'];

/** Hạng có min_points lớn nhất mà <= ranking. tiers sắp tăng dần theo min_points. */
function tierFor(tiersAsc, ranking) {
    let pick = null;
    for (const t of tiersAsc) {
        if (ranking >= Number(t.min_points)) pick = t;
        else break;
    }
    return pick ? pick.id : null;
}

/**
 * @param {{query: Function}} pool  pg pool/client (có .query)
 * @param {{memberId:number, pointType?:number}} opts
 * @returns {Promise<Array<{member,point_type,old_tier,new_tier,changed_at}>>}
 */
async function reconstruct(pool, { memberId, pointType } = {}) {
    const m = (await pool.query(
        'SELECT id, owner, customer FROM loyalty_member WHERE id=$1', [memberId]
    )).rows[0];
    if (!m) return [];

    const ptRows = (await pool.query(
        `SELECT DISTINCT t.point_type, pt.owner AS pt_owner
           FROM loyalty_point_transaction t
           JOIN loyalty_point_type pt ON pt.id = t.point_type
          WHERE t.member = $1 ${pointType ? 'AND t.point_type = $2' : ''}`,
        pointType ? [memberId, pointType] : [memberId]
    )).rows;

    const events = [];
    for (const pr of ptRows) {
        const ptId = pr.point_type;
        const isGlobal = pr.pt_owner == null;
        const keyCol = isGlobal ? 'customer' : 'member';
        const keyVal = isGlobal ? m.customer : m.id;

        const tiers = (await pool.query(
            `SELECT id, min_points, ordering FROM loyalty_tier
              WHERE deleted_at IS NULL AND owner = $1 AND point_type = $2
              ORDER BY min_points ASC, ordering ASC`,
            [m.owner, ptId]
        )).rows;
        if (!tiers.length) continue;

        // Sổ cái earn theo khoá ranking, sắp theo thời gian. Lấy năm để reset YTD đầu năm.
        const txs = (await pool.query(
            `SELECT points, created_at, EXTRACT(YEAR FROM created_at)::int AS yr
               FROM loyalty_point_transaction
              WHERE ${keyCol} = $1 AND point_type = $2 AND reason = ANY($3)
              ORDER BY created_at ASC, id ASC`,
            [keyVal, ptId, EARN_REASONS]
        )).rows;

        let curTier = null, curYear = null, ytd = 0;
        for (const tx of txs) {
            const yr = tx.yr;
            if (curYear === null) curYear = yr;
            // Sang năm mới: YTD reset 0 → xét lại hạng (khớp scheduler.recompute_all_tiers).
            if (yr !== curYear) {
                for (let y = curYear + 1; y <= yr; y++) {
                    ytd = 0;
                    const nt = tierFor(tiers, 0);
                    if (nt !== curTier) {
                        events.push({ member: m.id, point_type: ptId, old_tier: curTier,
                            new_tier: nt, changed_at: new Date(Date.UTC(y, 0, 1)) });
                        curTier = nt;
                    }
                }
                curYear = yr;
            }
            ytd += Number(tx.points);
            const nt = tierFor(tiers, Math.max(0, ytd));
            if (nt !== curTier) {
                events.push({ member: m.id, point_type: ptId, old_tier: curTier,
                    new_tier: nt, changed_at: tx.created_at });
                curTier = nt;
            }
        }
    }
    return events;
}

module.exports = { reconstruct, tierFor, EARN_REASONS };
