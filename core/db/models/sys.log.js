const {Model, DATATYPES} = require('./base');

class SysLog extends Model {
    constructor(db){
        super("sys_log", {
            id: {pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID"},
            username: {datatype: DATATYPES.STRING, required: true, label: "Username"},
            category: {datatype: DATATYPES.STRING, label: "Category"},
            action: {datatype: DATATYPES.STRING, required: true, label: "Action"},
            objectid: {datatype: DATATYPES.INTEGER, label: "Object ID"},
            info: {datatype: DATATYPES.JSON}
        }, db)
        this.name = "sys.log";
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
        return this._write(args, opts, {no_db_log: true});
    }
}

module.exports = SysLog;