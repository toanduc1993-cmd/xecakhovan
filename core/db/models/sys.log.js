const {Model, DATATYPES} = require('./base');

class SysLog extends Model {
    constructor(db){
        super("sys_log", {
            id: {pk: true, datatype: "serial"},
            username: {datatype: DATATYPES.STRING, required: true},
            category: {datatype: DATATYPES.STRING},
            action: {datatype: DATATYPES.STRING, required: true},
            objectid: {datatype: DATATYPES.INTEGER},
            info: {datatype: DATATYPES.JSON}
        }, db)
        this.name = "sys.log";
    }

    permissions(){
        return {
            read: 'sys_view_log'
        }
    }
}

module.exports = SysLog;