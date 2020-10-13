const {Model, DATATYPES} = require('./base');

class SysLog extends Model {
    constructor(db){
        super("sys_log", {
            id: {pk: true, datatype: "serial"},
            username: {datatype: DATATYPES.STRING, required: true},
            category: {datatype: DATATYPES.STRING},
            action: {datatype: DATATYPES.STRING, required: true},
            info: {datatype: DATATYPES.JSON}
        }, db)
        this.name = "sys.log";
    }
}

module.exports = SysLog;