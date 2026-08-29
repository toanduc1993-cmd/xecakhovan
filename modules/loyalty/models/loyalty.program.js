const moment = require('moment');
const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const { TRIGGERS, CONDITIONS_LOGIC } = require('./const');
const providers = require('../providers');

class LoyaltyProgram extends Model {
    constructor(db) {
        super('loyalty_program', {
            id:                    { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            owner:                 { datatype: DATATYPES.INTEGER,
                                     relationship: { model: 'wh.storer', ondelete: 'CASCADE' },
                                     label: 'Chủ hàng' },
            name:                  { datatype: DATATYPES.STRING, required: true, label: 'Tên' },
            active:                { datatype: DATATYPES.BOOLEAN, required: true, default: 'true', label: 'Áp dụng' },
            effective_date:        { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày bắt đầu' },
            expires_date:          { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày hết hạn' },
            trigger:               { datatype: DATATYPES.SHORT_STRING, required: true, label: 'Trigger' },
            trigger_config:        { datatype: DATATYPES.JSONB, label: 'Cấu hình trigger' },
            conditions_logic:      { datatype: "VARCHAR(3)", required: true, default: "'AND'", label: 'Kết hợp điều kiện' },
            priority:              { datatype: DATATYPES.SMALLINT, default: '9', label: 'Ưu tiên' },
            max_awards_per_member: { datatype: DATATYPES.INTEGER, label: 'Giới hạn số lần award/member' },
            notes:                 { datatype: DATATYPES.TEXT, label: 'Ghi chú' },
            deleted_at:            { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày xóa' },
        }, db);
        this._query_search_fields = ['name'];
    }

    permissions() {
        return {
            read:      auth.VIEW.id,
            write:     auth.PROGRAM_MANAGE.id,
            delete:    auth.PROGRAM_MANAGE.id,
            providers: auth.VIEW.id,
        };
    }

    async providers() {
        return {
            condition: providers.describe('condition'),
            reward:    providers.describe('reward'),
            trigger:   providers.describe('trigger'),
        };
    }

    async write(args, options) {
        if (!Object.values(TRIGGERS).includes(args.trigger)) {
            throw new Error('Trigger không hợp lệ: ' + args.trigger);
        }
        if (args.conditions_logic && !Object.values(CONDITIONS_LOGIC).includes(args.conditions_logic)) {
            throw new Error('conditions_logic phải là AND hoặc OR');
        }
        if (args.trigger !== 'manual') {
            if (!args.id && moment(args.expires_date).endOf('day').isBefore(moment())) {
                throw new Error('Ngày hết hạn phải sau hôm nay');
            }
            if (moment(args.expires_date).isBefore(moment(args.effective_date))) {
                throw new Error('Ngày áp dụng không đúng');
            }
            const StorerUser = this.db.getModel('wh.storer.user');
            if (!(await StorerUser.has_access(args.owner))) {
                throw new Error('Không có quyền với chủ hàng này');
            }
        }

        const Condition = this.db.getModel('loyalty.program.condition');
        const Reward = this.db.getModel('loyalty.program.reward');

        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            const model = await super.write(args, { ...(options || {}), _client: client });

            if (Array.isArray(args.conditions)) {
                const existing = await Condition._search([['program', '=', model.id]], { _client: client });
                const incomingIds = new Set(args.conditions.filter(c => c.id).map(c => c.id));
                for (const e of existing) {
                    if (!incomingIds.has(e.id)) {
                        await Condition.remove([['id', '=', e.id]], { _client: client });
                    }
                }
                for (const c of args.conditions) {
                    await Condition.write({
                        id: c.id || undefined,
                        program: model.id,
                        condition_provider: c.condition_provider,
                        config: c.config || {},
                        notes: c.notes || null,
                        ordering: c.ordering || 0,
                    }, { _client: client });
                }
            }
            if (Array.isArray(args.rewards)) {
                const existing = await Reward._search([['program', '=', model.id]], { _client: client });
                const incomingIds = new Set(args.rewards.filter(r => r.id).map(r => r.id));
                for (const e of existing) {
                    if (!incomingIds.has(e.id)) {
                        await Reward.remove([['id', '=', e.id]], { _client: client });
                    }
                }
                for (const r of args.rewards) {
                    await Reward.write({
                        id: r.id || undefined,
                        program: model.id,
                        reward_provider: r.reward_provider,
                        point_type: r.point_type,
                        config: r.config || {},
                        notes: r.notes || null,
                        ordering: r.ordering || 0,
                    }, { _client: client });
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
        const Condition = this.db.getModel('loyalty.program.condition');
        const Reward = this.db.getModel('loyalty.program.reward');
        for (const record of records) {
            record.conditions = await Condition.search([['program', '=', record.id]], { orderBy: ['ordering', 'asc', 'id', 'asc'] });
            // Kèm tên + phân loại điểm: sau khi tách điểm tiêu dùng / xét hạng, một chương
            // trình thường có 2 dòng reward cùng công thức khác loại điểm — không hiện loại
            // điểm thì 2 dòng trông y hệt nhau trên form.
            record.rewards = await Reward.search([['program', '=', record.id]], {
                orderBy: ['ordering', 'asc', 'id', 'asc'],
                includes: ['point_type'],
                fields: ['*', 'point_type.name', 'point_type.kind'],
            });
        }
        return records;
    }

    async active_programs_for(trigger, owner, opts = {}) {
        const now = opts.now || new Date();
        return this._search([
            ['deleted_at', '=', 'NULL'],
            ['owner', '=', owner],
            ['active', '=', true],
            ['trigger', '=', trigger],
            ['effective_date', '<=', now],
            ['expires_date', '>=', now],
        ], { orderBy: ['priority', 'desc', 'id', 'asc'] });
    }
}

module.exports = LoyaltyProgram;
