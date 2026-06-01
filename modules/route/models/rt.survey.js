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
        };
    }
}

module.exports = RtSurvey;
