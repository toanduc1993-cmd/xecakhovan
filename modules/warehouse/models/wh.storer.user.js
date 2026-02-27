const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class WhStorerUser extends Model {
    constructor(db){
        super("wh_storer_user", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            storer: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.storer', ondelete: "CASCADE"}, required: true, label: 'Chủ hàng'},
            party: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.party', ondelete: "CASCADE"}, required: true, label: 'User'},
        }, db);
        this.name = 'wh.storer.user';
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            mine: true,
            write: auth.MANAGE.id
        }
    }
    
    async write(args, options){
        return super.write(args, options);
    }
    async mine(){
        if (this._user_can(auth.ALL_STORER)){
            const Storer = this.db.getModel('wh.storer');
            let storers = await Storer.search([]);
            return storers.map(s => {
                return {
                    id: s.id, name: s.name, code: s.code
                }
            });
        }
        let storers = await this.search([['party', '=', this.user.party_id]], {
            includes: ['storer'],
            fields: ['storer.id', 'storer.name', 'storer.code']
        })
        return storers.map(w => {
            return {
                id: w.storer_id,
                name: w.storer_name,
                code: w.storer_code
            }
        });
    }
    async has_access(id){
        if (!this.user){
            return false;
        }
        if (this._user_can(auth.ALL_STORER)){
            return true;
        }
        let storers = await this.search([['party', '=', this.user.party_id], ['storer', '=', id]]);
        return storers.length > 0;
    }
}

module.exports = WhStorerUser;