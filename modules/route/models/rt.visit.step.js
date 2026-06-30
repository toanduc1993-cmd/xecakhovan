const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.visit.step — Dữ liệu từng bước trong quy trình 7 bước (payload JSONB).
 * step ∈ checkin · stock_check · display_photo · note · order · checkout · sync (Contract §0).
 */
class RtVisitStep extends Model {
    constructor(db) {
        super('rt_visit_step', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            visit: { datatype: DATATYPES.INTEGER, required, label: 'Viếng thăm', relationship: { model: 'rt.visit', ondelete: 'CASCADE' } },
            step: { datatype: DATATYPES.SHORT_STRING, required, label: 'Bước' },
            payload: { datatype: DATATYPES.JSONB, label: 'Dữ liệu' },
            photos: { datatype: DATATYPES.JSONB, label: 'Ảnh' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = RtVisitStep;
