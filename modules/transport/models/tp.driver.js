const Model= require('template-core').models.Model;
const DATATYPES = require('template-core').models.DATATYPES;
const auth = require('../auth');
class TpDriver extends Model {
    constructor(db){
        super("tp_driver", {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'res.party', ondelete: 'CASCADE'}, label: 'ID'},
            telegram_group: {datatype: DATATYPES.INTEGER, label: 'Telegram group'},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE.id,
            delete: auth.DELETE.id,
        }
    }

    async search(domains, options){
        let opts = Object.assign({
            includes: ['id'],
            fields: ['tp_dirver.id', 'tp_driver.telegram_group', 'id.name', 'id.email', 'id.mobile', 'id.id']
        }, options || {});
        let records = await super.search(domains, opts)
        return records.map(record => {
            return {
                id: record.id_id,
                name: record.id_name,
                mobile: record.id_mobile,
                email: record.id_email,
                telegram_group: record.telegram_group,
            }
        })
    }
}

module.exports = TpDriver;