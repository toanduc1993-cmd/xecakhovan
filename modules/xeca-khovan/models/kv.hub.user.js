const crypto = require('crypto');
const {Model, DATATYPES} = require('template-core').models;
const {withSchema} = require('../lib/schema');
const auth = require('../auth');
const {KvError, CODES} = require('../lib/errors');
const required = true;

/**
 * kv.hub.user — người thuộc kho trung chuyển (SPEC §2c). Ranh giới đối tác: người được gán hub chỉ thấy / thao tác yêu cầu,
 * chuyến của hub đó; tài xế đối tác chỉ được chọn cho yêu cầu / chuyến cùng hub. Sửa qua kv.hub.set_members.
 */
class KvHubUser extends Model {
    constructor(db){
        super('kv_hub_user', {
            id: {pk: true, datatype: 'UUID', label: 'ID'},
            hub: {datatype: 'UUID', required, label: 'Kho trung chuyển', relationship: {model: 'kv.hub'}},
            party: {datatype: DATATYPES.INTEGER, required, label: 'Người dùng / tài xế', relationship: {model: 'res.party'}},
        }, db);
    }

    permissions(){
        return {read: auth.MANAGE.id};
    }

    async write(){
        throw new KvError(CODES.VALIDATION, 'kv.hub.user chỉ ghi qua kv.hub.set_members');
    }
}

KvHubUser.newId = () => crypto.randomUUID();
module.exports = withSchema(KvHubUser);
