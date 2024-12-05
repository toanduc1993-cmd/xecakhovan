const {Model, DATATYPES} = require('./base');

class SysUsage extends Model {
    constructor(db){
        super("sys_usage", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL},
            username: {datatype: DATATYPES.STRING, required: true},
            action: {datatype: DATATYPES.STRING, required: true},
            url: {datatype: DATATYPES.STRING},
            started: {datatype: DATATYPES.TIMESTAMPTZ, required: true, label: "Bắt đầu"},
            duration: {datatype: DATATYPES.INTEGER, label: "Thời gian (ms)"},
            info: {datatype: DATATYPES.JSON},
            object_id: {datatype: DATATYPES.INTEGER, label: "Object Id"},
        }, db)
        this.name = "sys.usage";
    }

    permissions(){
        return {
            read: 'sys_view_log'
        }
    }

    /**
     * Just empty function. We do not want to hear from this table.
     * @param {*} args 
     */
    _publish_change(args){

    }

    async write(args, opts){
        //we do not want a loop of writing log here.
        opts = Object.assign({}, opts, {_no_log: true});
        return this._write(args, opts, {no_db_log: true});
    }
}

module.exports = SysUsage;