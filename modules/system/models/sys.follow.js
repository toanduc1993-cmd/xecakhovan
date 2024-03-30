const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class SysFollow extends Model {
    constructor(db){
        super("sys_follow", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            userid: {datatype: DATATYPES.INTEGER, required, label: 'User', relationship: {model: 'user', ondelete: 'CASCADE'}},
            oid: {datatype: DATATYPES.STRING, required, label: 'ObjectID'},
            follow: {datatype: DATATYPES.BOOLEAN, required, label: 'Follow', default: true},
        }, db);
    }

    permissions(){
        return {
        }
    }

    async write(args, opts){
        return this._write(args, opts, {no_db_log: true});
    }
}

module.exports = SysFollow;