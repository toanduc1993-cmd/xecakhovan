const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class InqInquiryQuote extends Model {
    constructor(db){
        super("inq_inquiry_quote", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            inquiry: {datatype: DATATYPES.BIGINT, required, label: 'Inquiry', relationship: {model: 'inq.inquiry', ondelete: 'CASCADE'}},
            quote: {datatype: DATATYPES.INTEGER, required, label: 'Báo giá', relationship: {model: 'sale.quotation', ondelete: 'CASCADE'}},
        }, db);
    }
}

module.exports = InqInquiryQuote;