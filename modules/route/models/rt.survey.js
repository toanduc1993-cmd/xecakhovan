const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.survey — Form khảo sát động (header + schema field JSONB).
 * Field schema: { key, label, type: number|text|select|photo|bool, options, required } (Contract §9).
 */
class RtSurvey extends Model {
    constructor(db) {
        super('rt_survey', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên khảo sát' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: 'true', label: 'Hiệu lực' },
            fields: { datatype: DATATYPES.JSONB, label: 'Schema field' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            forms: auth.MOBILE,
            submit: auth.MOBILE,
        };
    }

    /**
     * §9.1 — Danh sách form đang hiệu lực + schema field. Body: [{}]
     */
    async forms() {
        const rows = await this.search([['active', '=', true]]);
        return rows.map((s) => ({ id: s.id, name: s.name, fields: Array.isArray(s.fields) ? s.fields : [] }));
    }

    /**
     * §9.2 — Nộp kết quả khảo sát. Idempotent theo client_uuid.
     * Body: { client_uuid, form, visit, customer, answers, photo_ids, market_stock, competitor }
     */
    async submit(arg) {
        arg = arg || {};
        if (!arg.client_uuid) throw new Error('Thiếu client_uuid');
        const Answer = this.db.getModel('rt.survey.answer');
        const existed = await Answer.first([['client_uuid', '=', arg.client_uuid]]);
        if (existed) return { id: existed.id, status: existed.status };
        const rec = await Answer.write({
            client_uuid: arg.client_uuid,
            survey: arg.form,
            saleman: this.user.id,
            customer: arg.customer,
            visit: arg.visit || null,
            answers: arg.answers || {},
            photos: arg.photo_ids || [],
            market_stock: arg.market_stock || [],
            competitor: arg.competitor || [],
            status: 0,
        });
        return { id: rec.id, status: 0 };
    }
}

module.exports = RtSurvey;
