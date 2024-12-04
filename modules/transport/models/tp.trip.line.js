const Model = require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
const moment = require('moment');

class TpTripLine extends Model {
    constructor(db, trip) {
        super("tp_trip_line", {
            id: { pk: true, datatype: "serial", label: 'ID' },
            trip: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: trip || 'tp.trip', ondelete: 'CASCADE' }, label: 'Chuyến' },
            tporder: { datatype: DATATYPES.INTEGER, required: true, relationship: { model: 'tp.order' }, label: 'Vận đơn' },
            status: { datatype: DATATYPES.SMALLINT, required: true, label: 'Trạng thái' },
            delivered_point: { datatype: DATATYPES.INTEGER, label: 'Điểm giao hàng' },
            delivered_time: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời gian giao hàng' },
            weight: {datatype: DATATYPES.FLOAT, label: 'Trọng lượng', default: 0},
        }, db)

        this.statuses = {
            DRAFT: { id: 1, text: 'Chờ' },
            PICKED: { id: 20, text: 'Đã lấy' },
            REAPPOINTED: { id: 30, text: 'Hẹn giao lại' },
            DELIVERED: { id: 80, text: 'Đã giao' },
            DELIVERY_FAILED: { id: 81, text: 'Giao không thành công' },
        }
    }
}

module.exports = TpTripLine;