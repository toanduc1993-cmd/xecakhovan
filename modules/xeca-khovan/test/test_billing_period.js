// Giả lập máy chủ đặt giờ quốc tế: kỳ phải tính theo giờ Việt Nam bất kể múi giờ của tiến trình (YCBS-03 §3.3 mục 2).
process.env.TZ = 'UTC';
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const billing = require('../lib/billing');

/**
 * Cơ sở dữ liệu giả: bảng kv_statement trong bộ nhớ + nhóm lượt phí từ "bảng tổng hợp" (groups).
 * Chỉ hiểu đúng các câu lệnh của lib/billing.js (upsertStatements, chargeGroups, refreshMv).
 */
function fakePool({groups = [], statements = []} = {}){
    const log = [];
    const client = {
        query: async (sql, p = []) => {
            log.push(sql.trim().split(/\s+/).slice(0, 3).join(' '));
            if (/pg_try_advisory_xact_lock/.test(sql)) return {rows: [{ok: true}]};
            if (sql.startsWith('SELECT relation, party, period, SUM(amount)')){
                const lt = /period < \$1/.test(sql);
                return {rows: groups.filter(g => (lt ? g.period < p[0] : g.period === p[0]))};
            }
            if (sql.startsWith('SELECT id, status FROM kv_statement')){
                const rows = statements.filter(s => s.relation === p[0] && (s.party == null ? '' : s.party) === p[1] && s.period === p[2]);
                return {rows: rows.slice(0, 1)};
            }
            if (sql.startsWith('INSERT INTO kv_statement')){
                statements.push({id: p[0], relation: p[1], party: p[2], period: p[3], status: p[4], total: p[5], total_kg: p[6]});
                return {rows: []};
            }
            if (sql.startsWith('UPDATE kv_statement SET status = $2, total')){
                Object.assign(statements.find(s => s.id === p[0]), {status: p[1], total: p[2], total_kg: p[3]});
                return {rows: []};
            }
            return {rows: []};
        },
        release(){},
    };
    return {log, statements, connect: async () => client, query: client.query};
}

const NOV = [
    {relation: 'xeca_partner', party: 'Sao Nghệ', period: '2026-11', total: '70000', kg: '50'},
    {relation: 'btcom_xeca', party: '7', period: '2026-11', total: '75400', kg: '50'},
    {relation: 'xeca_partner', party: '', period: '2026-11', total: '1400', kg: '1'},
];

describe('Kỳ bảng kê theo giờ Việt Nam (tiến trình đặt giờ quốc tế)', () => {
    it('should run this file in UTC so the check is meaningful', () => {
        assert.equal(new Date(Date.UTC(2026, 10, 30, 18, 30)).getDate(), 30, 'getDate() theo UTC vẫn là ngày 30');
    });

    it('should map 18:30 UTC of 30/11 to period 2026-12 (01:30 ngày 01/12 giờ Việt Nam)', () => {
        assert.equal(billing.vnPeriod(new Date('2026-11-30T18:30:00Z')), '2026-12');
        assert.equal(billing.vnPeriod(new Date('2026-11-30T16:59:59Z')), '2026-11');
        assert.equal(billing.vnDate('2026-11-30T17:00:00Z'), '2026-12-01');
        assert.equal(billing.period(new Date('2026-12-31T17:00:00Z')), '2027-01');
    });

    it('should compute the previous period and the display text', () => {
        assert.equal(billing.prevPeriod('2026-12'), '2026-11');
        assert.equal(billing.prevPeriod('2026-01'), '2025-12');
        assert.equal(billing.periodText('2026-11'), '11/2026');
    });
});

describe('Lập bảng kê Nháp tự bù, không trùng (YCBS-03 §3.3 mục 2, SPEC-ycbs03-goi-B §2.1)', () => {
    it('should draft every past period with charges on 01/12 01:30 (UTC server) and not again on 02/12', async () => {
        const pool = fakePool({groups: NOV});
        const a = await billing.draftPending(pool, new Date('2026-11-30T18:30:00Z'));
        assert.deepEqual(a, {created: 3, updated: 0});
        assert.deepEqual(pool.statements.map(s => [s.relation, s.party, s.period, s.status]), [
            ['xeca_partner', 'Sao Nghệ', '2026-11', 'draft'], ['btcom_xeca', '7', '2026-11', 'draft'], ['xeca_partner', '', '2026-11', 'draft']]);
        const b = await billing.draftPending(pool, new Date('2026-12-01T18:30:00Z'));
        assert.deepEqual(b, {created: 0, updated: 3});
        assert.equal(pool.statements.length, 3);
    });

    it('should write the empty party as an empty string, never NULL', async () => {
        const pool = fakePool({groups: [{relation: 'xeca_partner', party: null, period: '2026-11', total: 1, kg: 1}]});
        await billing.draftPending(pool, new Date('2026-12-05T00:00:00Z'));
        assert.equal(pool.statements[0].party, '');
    });

    it('should reuse an old statement whose party is NULL instead of inserting a duplicate', async () => {
        const old = {id: 'old', relation: 'xeca_partner', party: null, period: '2026-11', status: 'draft', total: 0};
        const pool = fakePool({groups: [NOV[2]], statements: [old]});
        await billing.draftPending(pool, new Date('2026-12-02T00:00:00Z'));
        await billing.draftPending(pool, new Date('2026-12-03T00:00:00Z'));
        assert.equal(pool.statements.length, 1);
        assert.equal(pool.statements[0].total, 1400);
    });

    it('should turn a provisional statement into a draft and never touch a closed one', async () => {
        const pool = fakePool({groups: NOV.slice(0, 2), statements: [
            {id: 'p', relation: 'xeca_partner', party: 'Sao Nghệ', period: '2026-11', status: 'provisional', total: 1},
            {id: 'c', relation: 'btcom_xeca', party: '7', period: '2026-11', status: 'closed', total: 99}]});
        const r = await billing.draftPending(pool, new Date('2026-12-01T00:00:00Z'));
        assert.deepEqual(r, {created: 0, updated: 1});
        assert.equal(pool.statements.find(s => s.id === 'p').status, 'draft');
        assert.deepEqual(pool.statements.find(s => s.id === 'c'), {id: 'c', relation: 'btcom_xeca', party: '7', period: '2026-11', status: 'closed', total: 99});
    });

    it('should not draft the running month (it stays provisional)', async () => {
        const pool = fakePool({groups: [{relation: 'xeca_partner', party: 'Sao Nghệ', period: '2026-12', total: 1, kg: 1}]});
        assert.deepEqual(await billing.draftPending(pool, new Date('2026-12-10T00:00:00Z')), {created: 0, updated: 0});
        assert.deepEqual(await billing.upsertProvisional(pool, new Date('2026-12-10T00:00:00Z')), {created: 1, updated: 0});
        assert.equal(pool.statements[0].status, 'provisional');
    });

    it('should catch up a missed 1st: run on 05/12 still drafts November', async () => {
        const pool = fakePool({groups: NOV});
        assert.equal((await billing.draftPending(pool, new Date('2026-12-04T19:00:00Z'))).created, 3);
    });

    it('should lock the whole drafting run and refresh the summary view without blocking readers', async () => {
        const pool = fakePool({groups: NOV});
        await billing.draftPending(pool, new Date('2026-12-01T00:00:00Z'));
        assert.ok(pool.log.some(l => l.startsWith('REFRESH MATERIALIZED VIEW')), 'có làm mới');
        assert.ok(pool.log.includes('SELECT pg_advisory_xact_lock($1)'), 'có khoá tư vấn');
    });
});

describe('Kỳ tạm tính không chốt, không phản hồi được (YCBS-03 §3.3 mục 1)', () => {
    const db = {pool: fakePool(), log: async () => {}};
    const user = {username: 'doisoat'};
    it('should refuse to close a provisional statement or one of the running month', async () => {
        await assert.rejects(billing.closeStatement(db, {id: 'x', status: 'provisional', period: '2026-12'}, user, new Date('2026-12-10T00:00:00Z')),
            e => e.code === 'INVALID_TRANSITION' && /tạm tính/.test(e.details[0]));
        await assert.rejects(billing.closeStatement(db, {id: 'x', status: 'draft', period: '2026-12'}, user, new Date('2026-12-10T00:00:00Z')),
            e => e.code === 'INVALID_TRANSITION');
    });

    it('should refuse to confirm or dispute a provisional statement', async () => {
        await assert.rejects(billing.respond(db, {id: 'x', status: 'provisional'}, user, {status: 'confirmed'}), e => e.code === 'INVALID_TRANSITION');
        await assert.rejects(billing.respond(db, {id: 'x', status: 'provisional'}, user, {status: 'disputed', items: []}),
            e => e.code === 'INVALID_TRANSITION');
    });
});

describe('Bộ lọc và dòng tổng', () => {
    it('should validate filters', () => {
        assert.deepEqual(billing.normalizeFilters({from: '2026-11-17', to: '', kind: 'delivered', q: '  OUT.26 '}),
            {from: '2026-11-17', kind: 'delivered', q: 'OUT.26'});
        assert.throws(() => billing.normalizeFilters({from: '17/11/2026'}), e => e.code === 'VALIDATION');
        assert.throws(() => billing.normalizeFilters({kind: 'free'}), e => e.code === 'VALIDATION');
        assert.throws(() => billing.normalizeFilters({q: 'x'.repeat(51)}), e => e.code === 'VALIDATION');
    });

    it('should count trips without adjustments and sum kg and money', () => {
        const t = billing.totalsOf([{kind: 'delivered', weight_kg: '25.5', amount: '35700'}, {kind: 'redelivery', weight_kg: '10', amount: '14000'},
            {kind: 'adjustment', weight_kg: '0', amount: '-1000'}]);
        assert.deepEqual(t, {count: 2, total_kg: 35.5, total: 48700, total_words: 'Bốn mươi tám nghìn bảy trăm đồng'});
    });

    it('should give a 05 working day response deadline', () => {
        const d = billing.responseDeadline(new Date('2026-12-01T03:00:00Z'), new Set());
        assert.ok(d > new Date('2026-12-01T03:00:00Z'));
    });
});
