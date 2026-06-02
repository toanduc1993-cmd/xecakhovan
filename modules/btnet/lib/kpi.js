/**
 * Chấm điểm KPI K1–K5 (Pilot R-BE-3) — logic thuần, không phụ thuộc DB.
 * Trọng số: K1 35% · K2 20% · K3 15% · K4 15% · K5 15%.
 * total_score = Σ (pct_i × weight_i); verdict theo ngưỡng.
 */
const WEIGHTS = { k1: 0.35, k2: 0.20, k3: 0.15, k4: 0.15, k5: 0.15 };

/** % = num/den × 100, làm tròn 1 chữ số thập phân; den ≤ 0 → 0. */
function pct(num, den) {
    if (!den || den <= 0) return 0;
    return Math.round((num / den) * 1000) / 10;
}

/** Tổng điểm = Σ pct_i × weight_i (thang 0..100+), làm tròn 1 chữ số. */
function totalScore(ks) {
    const s = WEIGHTS.k1 * (ks.k1.pct || 0)
        + WEIGHTS.k2 * (ks.k2.pct || 0)
        + WEIGHTS.k3 * (ks.k3.pct || 0)
        + WEIGHTS.k4 * (ks.k4.pct || 0)
        + WEIGHTS.k5 * (ks.k5.pct || 0);
    return Math.round(s * 10) / 10;
}

/** ≥100 Outstanding · 85–99 Good · 70–84 Satisfactory · <70 Below. */
function verdict(score) {
    if (score >= 100) return 'Outstanding';
    if (score >= 85) return 'Good';
    if (score >= 70) return 'Satisfactory';
    return 'Below';
}

module.exports = { WEIGHTS, pct, totalScore, verdict };
