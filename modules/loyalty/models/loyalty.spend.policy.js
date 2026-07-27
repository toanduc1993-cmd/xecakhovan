const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const { CONDITIONS_LOGIC } = require('./const');
const providers = require('../providers');

class LoyaltySpendPolicy extends Model {
    constructor(db) {
        super('loyalty_spend_policy', {
            id:               { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            owner:            { datatype: DATATYPES.INTEGER, required: true,
                                relationship: { model: 'wh.storer', ondelete: 'CASCADE' },
                                label: 'Chủ hàng' },
            name:             { datatype: DATATYPES.STRING, required: true, label: 'Tên' },
            active:           { datatype: DATATYPES.BOOLEAN, required: true, default: 'true', label: 'Áp dụng' },
            applies_to:       { datatype: DATATYPES.SHORT_STRING, required: true, default: "'all_spend'",
                                label: 'Phạm vi áp dụng' },
            point_type:       { datatype: DATATYPES.INTEGER, required: true,
                                relationship: { model: 'loyalty.point.type', ondelete: 'RESTRICT' },
                                label: 'Loại điểm' },
            effective_date:   { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày bắt đầu' },
            expires_date:     { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày hết hạn' },
            conditions_logic: { datatype: 'VARCHAR(3)', required: true, default: "'AND'", label: 'Kết hợp điều kiện' },
            priority:         { datatype: DATATYPES.SMALLINT, default: '9', label: 'Ưu tiên' },
            notes:            { datatype: DATATYPES.TEXT, label: 'Ghi chú' },
            deleted_at:       { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày xóa' },
        }, db);
        this._query_search_fields = ['name'];
    }

    permissions() {
        return {
            read:      auth.VIEW.id,
            write:     auth.SPEND_POLICY.id,
            delete:    auth.SPEND_POLICY.id,
            providers: auth.VIEW.id,
        };
    }

    async providers() {
        return {
            spend_condition: providers.describe('spend_condition'),
            spend_limit:     providers.describe('spend_limit'),
        };
    }

    async write(args, options) {
        if (args.conditions_logic && !Object.values(CONDITIONS_LOGIC).includes(args.conditions_logic)) {
            throw new Error('conditions_logic phải là AND hoặc OR');
        }
        if (args.effective_date && args.expires_date &&
            moment(args.expires_date).isBefore(moment(args.effective_date))) {
            throw new Error('Ngày áp dụng không đúng');
        }
        const StorerUser = this.db.getModel('wh.storer.user');
        if (!(await StorerUser.has_access(args.owner))) {
            throw new Error('Không có quyền với chủ hàng này');
        }

        const Condition = this.db.getModel('loyalty.spend.policy.condition');
        const Limit = this.db.getModel('loyalty.spend.policy.limit');
        const PolicyReward = this.db.getModel('loyalty.spend.policy.reward');

        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            const model = await super.write(args, { ...(options || {}), _client: client });

            if (Array.isArray(args.conditions)) {
                const existing = await Condition._search([['policy', '=', model.id]], { _client: client });
                const incomingIds = new Set(args.conditions.filter(c => c.id).map(c => c.id));
                for (const e of existing) {
                    if (!incomingIds.has(e.id)) {
                        await Condition.remove([['id', '=', e.id]], { _client: client });
                    }
                }
                for (const c of args.conditions) {
                    await Condition.write({
                        id: c.id || undefined,
                        policy: model.id,
                        condition_provider: c.condition_provider,
                        config: c.config || {},
                        notes: c.notes || null,
                        ordering: c.ordering || 0,
                    }, { _client: client });
                }
            }

            if (Array.isArray(args.limits)) {
                const existing = await Limit._search([['policy', '=', model.id]], { _client: client });
                const incomingIds = new Set(args.limits.filter(l => l.id).map(l => l.id));
                for (const e of existing) {
                    if (!incomingIds.has(e.id)) {
                        await Limit.remove([['id', '=', e.id]], { _client: client });
                    }
                }
                for (const l of args.limits) {
                    await Limit.write({
                        id: l.id || undefined,
                        policy: model.id,
                        limit_provider: l.limit_provider,
                        config: l.config || {},
                        notes: l.notes || null,
                        ordering: l.ordering || 0,
                    }, { _client: client });
                }
            }

            // Bridge policy ↔ reward_item. Mảng trống = xoá hết = policy áp toàn bộ quà (theo owner+point_type).
            if (Array.isArray(args.rewards)) {
                const existing = await PolicyReward._search([['policy', '=', model.id]], { _client: client });
                const incoming = new Set(args.rewards.map(r => Number(r)).filter(Boolean));
                for (const e of existing) {
                    if (!incoming.has(Number(e.reward_item))) {
                        await PolicyReward.remove([['id', '=', e.id]], { _client: client });
                    }
                }
                const existingSet = new Set(existing.map(e => Number(e.reward_item)));
                for (const rid of incoming) {
                    if (!existingSet.has(rid)) {
                        await PolicyReward.write({ policy: model.id, reward_item: rid }, { _client: client });
                    }
                }
            }

            await client.query('COMMIT');
            client.emit('committed');
            return model;
        } catch (e) {
            await client.query('ROLLBACK');
            throw e;
        } finally {
            client.release();
        }
    }

    async remove(domains, options) {
        const records = await this._search(domains, {});
        const client = (options && options._client) || null;
        for (const r of records) {
            const opts = client ? { _client: client } : {};
            await this._write({ id: r.id, deleted_at: new Date(), active: false }, opts);
        }
        return { rowCount: records.length };
    }

    async search(domains, opts) {
        if (!this._user_can(auth.ALL_STORER)) {
            const SU = this.db.getModel('wh.storer.user');
            const my = await SU.search([['party', '=', this.user.party_id]]);
            if (Array.isArray(domains)) {
                domains.unshift(['owner', 'IN', my.map(s => s.storer)]);
            }
        }
        if (Array.isArray(domains)) {
            domains.unshift(['deleted_at', '=', 'NULL']);
        }
        return this._search(domains, opts, {});
    }

    async read(domains, opts) {
        const records = await this.search(domains, opts);
        const Condition = this.db.getModel('loyalty.spend.policy.condition');
        const Limit = this.db.getModel('loyalty.spend.policy.limit');
        const PolicyReward = this.db.getModel('loyalty.spend.policy.reward');
        for (const record of records) {
            record.conditions = await Condition.search([['policy', '=', record.id]], { orderBy: ['ordering', 'asc', 'id', 'asc'] });
            record.limits = await Limit.search([['policy', '=', record.id]], { orderBy: ['ordering', 'asc', 'id', 'asc'] });
            const bridges = await PolicyReward.search([['policy', '=', record.id]], {
                includes: ['reward_item'],
                fields: ['*', 'reward_item.name'],
            });
            record.rewards = bridges.map(b => Number(b.reward_item));
            record.rewards_named = bridges.map(b => ({ id: Number(b.reward_item), name: b.reward_item_name }));
        }
        return records;
    }

    /**
     * Policy áp cho MỌI lần tiêu điểm của (owner, point_type):
     *   applies_to = 'all_spend' → dùng cho cả redeem + order_payment.
     */
    async active_policies_for(owner, point_type, opts = {}) {
        const now = opts.now || new Date();
        return this._search([
            ['deleted_at', '=', 'NULL'],
            ['owner', '=', owner],
            ['point_type', '=', point_type],
            ['active', '=', true],
            ['applies_to', '=', 'all_spend'],
            '|', ['effective_date', '=', 'NULL'], ['effective_date', '<=', now],
            '|', ['expires_date', '=', 'NULL'], ['expires_date', '>=', now],
        ], { orderBy: ['priority', 'desc', 'id', 'asc'] });
    }

    /**
     * Policy áp cho 1 lần đổi quà:
     *   (a) toàn bộ policy applies_to='all_spend' cùng owner+point_type
     *   (b) policy applies_to='specific_rewards' CÓ bridge với reward_item.
     * AND kết hợp ở lib/spend.js.
     */
    async active_policies_for_reward(owner, point_type, reward_item, opts = {}) {
        const now = opts.now || new Date();
        const global = await this.active_policies_for(owner, point_type, opts);
        const PolicyReward = this.db.getModel('loyalty.spend.policy.reward');
        const bridges = await PolicyReward._search([['reward_item', '=', reward_item]]);
        if (!bridges.length) return global;
        const scopedIds = bridges.map(b => b.policy);
        const scoped = await this._search([
            ['deleted_at', '=', 'NULL'],
            ['id', 'IN', scopedIds],
            ['owner', '=', owner],
            ['point_type', '=', point_type],
            ['active', '=', true],
            ['applies_to', '=', 'specific_rewards'],
            '|', ['effective_date', '=', 'NULL'], ['effective_date', '<=', now],
            '|', ['expires_date', '=', 'NULL'], ['expires_date', '>=', now],
        ], { orderBy: ['priority', 'desc', 'id', 'asc'] });
        return [...global, ...scoped];
    }
}

module.exports = LoyaltySpendPolicy;
