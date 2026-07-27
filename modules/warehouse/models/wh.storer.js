const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class WhStorer extends Model {
    constructor(db){
        super("wh_storer", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            name: {datatype: "VARCHAR(100)", required: true, label: 'Tên'},
            code: {datatype: DATATYPES.SHORT_STRING, unique: true, required: true, label: 'Mã'},
            email: {datatype: DATATYPES.STRING, required: true, label: 'Email'},
            address: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.address'}, label: 'Địa chỉ'}
        }, db);
        this.name = 'wh.storer';
        this._query_search_fields = ['name', 'code'];
    }

    permissions(){
        return {
            read: true,
            list: true,
            write: auth.MANAGE.id
        }
    }
    
    async write(args, options){
        // address là FK tới res.address. Form gửi 0 khi không chọn địa chỉ,
        // nhưng không có res.address id=0 → vi phạm FK. Chuẩn hóa về null.
        if (args && !args.address){
            args.address = null;
        }
        return super.write(args, options);
    }

    can_user_view_all(user){
        return this.db.app.auth.user_can(user, auth.ALL_STORER);
    }

    async search(domains, options){
        if (!this._user_can(auth.ALL_STORER)){
            if (!domains){
                domains = [];
            }
            //dung chung config owner voi module warehouse.
            const StorerUser = this.db.getModel('wh.storer.user', this.context);
            let my_storer = await StorerUser.search([['party', '=', this.user.party_id]]);
            domains.push(['id', 'IN', my_storer.map(s => s.storer)]);
        }
        return super.search(domains, options);
    }

    async list(domains, options){
        const items = await this.search(domains, options);
        return items.map(item => {
            return {
                id: item.id,
                name: item.name
            }
        })
    }
}

module.exports = WhStorer;