const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const required = true;

/**
 * rt.survey.answer — Kết quả khảo sát / tồn thị trường / giá đối thủ. Idempotent theo client_uuid.
 */
class RtSurveyAnswer extends Model {
    constructor(db) {
        super('rt_survey_answer', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, required, label: 'Client UUID' },
            survey: { datatype: DATATYPES.INTEGER, required, label: 'Khảo sát', relationship: { model: 'rt.survey' } },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            customer: { datatype: DATATYPES.INTEGER, label: 'Điểm bán', relationship: { model: 'wh.customer' } },
            visit: { datatype: DATATYPES.INTEGER, label: 'Viếng thăm', relationship: { model: 'rt.visit', ondelete: 'SET NULL' } },
            answers: { datatype: DATATYPES.JSONB, label: 'Câu trả lời' },
            photos: { datatype: DATATYPES.JSONB, label: 'Ảnh' },
            market_stock: { datatype: DATATYPES.JSONB, label: 'Tồn thị trường' },
            competitor: { datatype: DATATYPES.JSONB, label: 'Giá đối thủ' },
            status: { datatype: DATATYPES.INTEGER, required, default: '0', label: 'Trạng thái' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }
}

module.exports = RtSurveyAnswer;
