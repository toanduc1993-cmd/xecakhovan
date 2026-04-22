/**
 * FIFO/FEFO allocation algorithm — pure function, no DB dependencies.
 *
 * Given a sorted list of inventory candidates (sorted by expired_date, receive_date asc
 * — i.e. FEFO first, then FIFO), allocate `requested` quantity across candidates.
 *
 * Returns an array of allocations: [{ candidateId, take }]
 * Throws if total available stock < requested.
 */
function allocate(candidates, requested) {
    if (!Array.isArray(candidates)) throw new Error('candidates must be an array');
    if (typeof requested !== 'number' || requested <= 0) throw new Error('requested must be a positive number');

    const total = candidates.reduce((sum, c) => sum + c.qty_instock, 0);
    if (total < requested) {
        throw new Error('Số lượng tồn kho không đủ');
    }

    const allocations = [];
    let remaining = requested;

    for (const candidate of candidates) {
        if (remaining <= 0) break;
        const take = Math.min(candidate.qty_instock, remaining);
        if (take > 0) {
            allocations.push({ candidateId: candidate.id, take: round(take, 4) });
            remaining = round(remaining - take, 4);
        }
    }

    return allocations;
}

function round(value, decimals) {
    return Math.round(value * Math.pow(10, decimals)) / Math.pow(10, decimals);
}

module.exports = { allocate };
