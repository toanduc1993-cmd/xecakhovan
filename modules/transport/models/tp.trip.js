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

    async search(domains, opts){
        let results = await super.search(domains, opts);
        let status_map = {};
        Object.values(this.statuses).map(s => {
            status_map[s.id] = s;
        })
        for(let r of results){
            r.status_text = status_map[r.status] ? status_map[r.status].text : '-';
        }
        return results;
    }

    async write(data, options){
        let lines = data.lines;
        //TODO: save history
        let current_lines = [];
        if (data.id){
            //TODO: check trang thai.
            let inv = await this.findById(data.id);
            if (inv.status != this.statuses.DRAFT.id){
                throw new Error('Không thể cập nhật ở trạng thái này');
            }
            current_lines = await this.lines.search([['trip', '=', data.id]]);
            delete data.code;
            delete data.status;
        }else{
            data.status = this.statuses.DRAFT.id;
        }
        //prepare lines
        let unchanged_ids = lines.filter(l => l.id).map(l => l.id);
        let should_removed = current_lines.filter(l => {
            return !unchanged_ids.includes(l.id);
        });
        //re-use line id. be carefull when map line with order.
        let new_lines = lines.map(l => {
            if (!l.id && should_removed.length > 0){
                let line = should_removed.pop();
                l.id = line.id;
            }
            return l;
        });
        for(let line of new_lines){
            let exist = await this.lines.count([['tporder', '=', line.tporder], ['is_delivered', '=', false], ['id', '<>', line.id]]);
            if (exist > 0){
                throw new Error(`Vận đơn ${line.order.code} đã được thêm vào chuyến khác`);
            }
        }
        let _client = await this.pool.connect();
        try{
            //start transaction
            await _client.query("BEGIN");
            let order = await super.write(data, {_client});
            for(let line of should_removed){
                await this.lines.remove([['id', '=', line.id]], {_client});
            }
            for(let line of new_lines){
                line.tporder = order.id;
                await this.lines.write(line, {_client});
            }
            await _client.query("COMMIT");
            return order;
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        } finally {
            _client.release();
        }
    }
}

module.exports = TpTrip;