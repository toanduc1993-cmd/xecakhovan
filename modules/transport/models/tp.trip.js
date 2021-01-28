const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');

class TpTripLine extends Model {
    constructor(db, trip){
        super("tp_trip_line", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            trip: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: trip || 'tp.trip'}, label: 'Chuyến'},
            tporder: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'tp.order'}, label: 'Vận đơn'},
            is_delivered: {datatype: DATATYPES.BOOLEAN, required: true, default: false, label: 'Đã giao'},
            delivered_point: {datatype: DATATYPES.INTEGER, label: 'Điểm giao hàng'},
            delivered_time: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời gian giao hàng'}
        }, db)
    }
}

class TpTrip extends Model {
    constructor(db){
        super("tp_trip", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            vehicle: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'tp.vehicle'}, label: 'Xe'},
            driver: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'tp.driver'}, label: 'Lái xe'},
            planned_date: {datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày xuất phát'},
            status: {datatype: DATATYPES.SMALLINT, label: 'Trạng thái', required: true},
            notes: {datatype: DATATYPES.STRING, label: 'Ghi chú'},
        }, db);

        this.statuses = {
            DRAFT: {id: 1, text: 'Mới'},
            ON_ROAD: {id: 20, text: 'Đang đi'},
            COMPLETED: {id: 80, text: 'Hoàn thành'},
            CANCELED: {id: 99, text: 'Hủy'},
        }

        this.lines = new TpTripLine(db, this);
        db.register_instance('tp.trip.line', this.lines);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.DELETE.id,
        }
    }
}

module.exports = TpTrip;