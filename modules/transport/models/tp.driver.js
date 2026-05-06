const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
class TpDriver extends Model {
    constructor(db){
        super("tp_driver", {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'res.party', ondelete: 'CASCADE'}, label: 'ID'},
            telegram_group: {datatype: DATATYPES.BIGINT, label: 'Telegram group'},
            mattermost_user_id: {datatype: DATATYPES.STRING, label: 'Mattermost User Id'},
            vehicle: {datatype: DATATYPES.INTEGER, relationship: {model: 'tp.vehicle'}, label: 'Xe'},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            fetch: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.DELETE.id,
        }
    }

    async search(domains, options){
        let opts = Object.assign({
            includes: ['id', 'vehicle'],
            fields: ['*', 'id.name', 'id.mobile', 'id.id', 'vehicle.name']
        }, options || {});
        let records = await super.search(domains, opts)
        return records.map(record => {
            return {
                id: record.id_id,
                name: record.id_name,
                mobile: record.id_mobile,
                email: record.id_email,
                telegram_group: record.telegram_group,
                mattermost_user_id: record.mattermost_user_id,
                vehicle: record.vehicle,
                vehicle_name: record.vehicle_name,
            }
        })
    }
}

module.exports = TpDriver;