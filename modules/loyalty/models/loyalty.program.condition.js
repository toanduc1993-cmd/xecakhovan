const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');

class LoyaltyProgramCondition extends Model {
    constructor(db) {
        super('loyalty_program_condition', {
            id:                 { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            program:            { datatype: DATATYPES.INTEGER, required: true,
                                  relationship: { model: 'loyalty.program', ondelete: 'CASCADE' },
                                  label: 'Chương trình' },
            condition_provider: { datatype: DATATYPES.SHORT_STRING, required: true, label: 'Provider' },
            config:             { datatype: DATATYPES.JSONB, label: 'Cấu hình' },
            notes:              { datatype: DATATYPES.STRING, label: 'Ghi chú' },
            ordering:           { datatype: DATATYPES.SMALLINT, default: '0', label: 'Thứ tự' },
        }, db);
    }

    permissions() {
        return {
            read:   auth.VIEW.id,
            write:  auth.PROGRAM_MANAGE.id,
            delete: auth.PROGRAM_MANAGE.id,
        };
    }
}

module.exports = LoyaltyProgramCondition;
