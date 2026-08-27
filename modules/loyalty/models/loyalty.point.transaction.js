const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

class LoyaltyPointTransaction extends Model {
    constructor(db) {
        super('loyalty_point_transaction', {
            id:            { pk: true, datatype: DATATYPES.BIG_SERIAL, label: 'ID' },
            owner:         { datatype: DATATYPES.INTEGER, required: true,
                             relationship: { model: 'wh.storer', ondelete: 'CASCADE' },
                             label: 'Chủ hàng' },
            member:        { datatype: DATATYPES.INTEGER, required: true,
                             relationship: { model: 'loyalty.member', ondelete: 'CASCADE' },
                             label: 'Thành viên' },
            customer:      { datatype: DATATYPES.INTEGER, required: true,
                             relationship: { model: 'wh.customer', ondelete: 'CASCADE' },
                             label: 'Khách hàng' },
            point_type:    { datatype: DATATYPES.INTEGER, required: true,
                             relationship: { model: 'loyalty.point.type', ondelete: 'RESTRICT' },
                             label: 'Loại điểm' },
            program:       { datatype: DATATYPES.INTEGER,
                             relationship: { model: 'loyalty.program', ondelete: 'SET NULL' },
                             label: 'Chương trình' },
            sale_order:    { datatype: DATATYPES.INTEGER,
                             relationship: { model: 'sale.order', ondelete: 'SET NULL' },
                             label: 'Đơn hàng' },
            event_ref:     { datatype: DATATYPES.STRING, label: 'Event reference (idempotency key)' },
            points:        { datatype: DATATYPES.DECIMAL, required: true, label: 'Điểm' },
            balance_after: { datatype: DATATYPES.DECIMAL, required: true, label: 'Số dư sau giao dịch' },
            remaining:     { datatype: DATATYPES.DECIMAL, label: 'Điểm còn lại (chưa tiêu/hết hạn)' },
            matures_at:    { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày điểm có hiệu lực' },
            expires_at:    { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày hết hạn điểm' },
            reason:        { datatype: DATATYPES.STRING, label: 'Lý do' },
            payment_status:{ datatype: DATATYPES.SHORT_STRING, label: 'Trạng thái thanh toán',
                             default: 'paid' },
            meta:          { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
    }

    permissions() {
        return {
            read:   auth.MEMBER_VIEW.id,
            write:  auth.ADJUST.id,
            delete: false,
        };
    }

    async init() {
        await super.init();
        await this._post_schema();
    }

    async sync() {
        await super.sync();
        await this._post_schema();
    }

    async _post_schema() {
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS idx_loyalty_ptx_member_type_id
                 ON ${this.tableName} (member, point_type, id DESC)`
        );
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS idx_loyalty_ptx_payment_status
                 ON ${this.tableName} (payment_status) WHERE payment_status IS NOT NULL`
        );
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS idx_loyalty_ptx_customer_type_id
                 ON ${this.tableName} (customer, point_type, id DESC)`
        );
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS idx_loyalty_ptx_program_order
                 ON ${this.tableName} (program, sale_order) WHERE sale_order IS NOT NULL`
        );
        await this.pool.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_ptx_program_event_ref
                 ON ${this.tableName} (program, event_ref, point_type) WHERE event_ref IS NOT NULL`
        );
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS idx_loyalty_ptx_matures_at
                 ON ${this.tableName} (matures_at) WHERE matures_at IS NOT NULL`
        );
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS idx_loyalty_ptx_expires_at
                 ON ${this.tableName} (expires_at) WHERE expires_at IS NOT NULL`
        );
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS idx_loyalty_ptx_fefo
                 ON ${this.tableName} (member, point_type, expires_at ASC NULLS LAST, id ASC)
                 WHERE remaining > 0`
        );
        await this.pool.query(
            `CREATE INDEX IF NOT EXISTS idx_loyalty_ptx_fefo_customer
                 ON ${this.tableName} (customer, point_type, expires_at ASC NULLS LAST, id ASC)
                 WHERE remaining > 0`
        );
        await this.pool.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_ptx_expiry_deduct
                ON ${this.tableName} (event_ref)
                WHERE reason = 'expiry_deduct'
        `);
        // Chống nhân đôi dòng mirror của script cutover tách điểm xét hạng.
        // idx_loyalty_ptx_program_event_ref KHÔNG đỡ được: khoá của nó có `program`, mà mirror
        // của manual_adjust có program = NULL — Postgres coi mỗi NULL là distinct.
        await this.pool.query(`
            CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_ptx_rankmirror
                ON ${this.tableName} (event_ref)
                WHERE event_ref LIKE 'rankmirror:%'
        `);
        await this.pool.query(`
            DO $$ BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'loyalty_ptx_points_nonzero') THEN
                    ALTER TABLE ${this.tableName}
                      ADD CONSTRAINT loyalty_ptx_points_nonzero CHECK (points <> 0);
                END IF;
            END $$;
        `);
    }

    async current_balance(memberId, pointTypeId, { isGlobal, customerId, _client } = {}) {
        const text = isGlobal
            ? `SELECT balance_after FROM ${this.tableName}
                WHERE customer=$1 AND point_type=$2 ORDER BY id DESC LIMIT 1`
            : `SELECT balance_after FROM ${this.tableName}
                WHERE member=$1 AND point_type=$2 ORDER BY id DESC LIMIT 1`;
        const key = isGlobal ? customerId : memberId;
        const pool = _client || this.pool;
        const rs = await pool.query({ text, values: [key, pointTypeId] });
        return rs.rows.length ? Number(rs.rows[0].balance_after) : 0;
    }

    /**
     * Available balance = SUM(remaining) of matured, non-expired award TXs.
     */
    async available_balance(memberId, pointTypeId, { isGlobal, customerId, _client } = {}) {
        const key = isGlobal ? customerId : memberId;
        const keyCol = isGlobal ? 'customer' : 'member';
        const pool = _client || this.pool;
        const rs = await pool.query({
            text: `SELECT COALESCE(SUM(remaining), 0) AS available
                     FROM ${this.tableName}
                    WHERE ${keyCol}=$1 AND point_type=$2
                      AND remaining > 0
                      AND (matures_at IS NULL OR matures_at <= NOW())
                      AND (expires_at IS NULL OR expires_at > NOW())`,
            values: [key, pointTypeId],
        });
        return Number(rs.rows[0].available);
    }

    /**
     * Điểm xét hạng = SUM(points) trong năm hiện tại, chỉ tính các reason ảnh hưởng tới
     * "công sức tích lũy":
     *   - program_award / manual_adjust: cộng (hoặc trừ nếu admin chỉnh tay).
     *   - return_deduct: trừ — đơn bị hoàn không xứng đáng tính vào xét hạng.
     * Loại trừ: redeem, expiry_deduct, inactivity_clear — KH đã tích đủ rồi, việc
     * tiêu/hết hạn/xóa không ảnh hưởng tới hạng năm đó.
     */
    async ytd_earned(memberId, pointTypeId, { isGlobal, customerId, _client } = {}) {
        const key = isGlobal ? customerId : memberId;
        const keyCol = isGlobal ? 'customer' : 'member';
        const pool = _client || this.pool;
        const rs = await pool.query({
            text: `SELECT COALESCE(SUM(points), 0) AS earned
                     FROM ${this.tableName}
                    WHERE ${keyCol}=$1 AND point_type=$2
                      AND reason IN ('program_award', 'manual_adjust', 'return_deduct')
                      AND created_at >= DATE_TRUNC('year', NOW())`,
            values: [key, pointTypeId],
        });
        return Math.max(0, Number(rs.rows[0].earned));
    }

    /**
     * Pending (immature) points = SUM(remaining) of not-yet-matured award TXs.
     */
    async pending_points(memberId, pointTypeId, { isGlobal, customerId, _client } = {}) {
        const key = isGlobal ? customerId : memberId;
        const keyCol = isGlobal ? 'customer' : 'member';
        const pool = _client || this.pool;
        const rs = await pool.query({
            text: `SELECT COALESCE(SUM(remaining), 0) AS pending
                     FROM ${this.tableName}
                    WHERE ${keyCol}=$1 AND point_type=$2
                      AND remaining > 0
                      AND matures_at IS NOT NULL AND matures_at > NOW()`,
            values: [key, pointTypeId],
        });
        return Number(rs.rows[0].pending);
    }

    async search(domains, opts) {
        if (!this._user_can(auth.ALL_STORER)) {
            const SU = this.db.getModel('wh.storer.user');
            const my = await SU.search([['party', '=', this.user.party_id]]);
            if (Array.isArray(domains)) {
                domains.unshift(['owner', 'IN', my.map(s => s.storer)]);
            }
        }
        return this._search(domains, opts, {});
    }
}

module.exports = LoyaltyPointTransaction;
