const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
class TpNotification extends Model {
    constructor(db){
        super("tp_notification", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: DATATYPES.STRING, label: 'Tên'},
            owner: {datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: {model: 'wh.storer'}},
            status: {datatype: DATATYPES.INTEGER, label: "Trạng thái"},
            carrier: {datatype: DATATYPES.INTEGER, label: "Đơn vị vận chuyển", relationship: {model: 'tp.carrier'}},
            provider: {datatype: DATATYPES.STRING, label: "NCC", relationship: {model: 'sys.service.provider'}},
            template: {datatype: DATATYPES.STRING_LONG, label: "Mẫu"},
        }, db)
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.DELETE.id,
        }
    }

    async find_config(args){
        let sql = `SELECT 
        * 
        FROM ${this.tableName} WHERE status=$1 AND (owner = $2 OR owner IS NULL) AND (carrier = $3 OR carrier IS NULL)
        ORDER BY 
            CASE
                WHEN owner is null AND carrier is null THEN 1
                WHEN carrier is null THEN 20
                WHEN owner is null THEN 21
                ELSE 30
            END
            DESC
        LIMIT 1`;
        let rs = await this.pool.query({
            text: sql,
            values: [args.status, args.owner, args.carrier]
        })
        return rs.rows[0];
    }
}

module.exports = TpNotification;