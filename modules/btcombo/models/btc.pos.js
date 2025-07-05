const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class BtcPOS extends Model {
    constructor(db){
        super("btc_pos", {
            id: {pk: true, datatype: DATATYPES.INTEGER, label: "ID"},
            province: {datatype: DATATYPES.INTEGER, required, label: 'Tỉnh', relationship: {model: 'btc.region'}},
            code: {datatype: DATATYPES.TEXT, required, label: "Mã điểm bán", unique: true},
            name: {datatype: DATATYPES.TEXT, required, label: "Tên"},
        }, db);

        this._query_search_fields = ['code', 'name'];
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: auth.VIEW.id,
        }
    }

    async write(args, opts){
        //tạo user
        const User = this.db.getModel("user");
        if (args.id){
            //must check valid id first
            await this.findById(args.id);
            await User.write({
                id: args.id,
                name: args.name,
                email: args.code + "@vnp.combo",
                password: args.password,
            }, opts);
        }else{
            //create new user
            const Setting = this.db.getModel('res.setting');
            const role = await Setting.readInt('btc.pos.role', 0);
            const user = await User.write({
                username: 'vnp_' + args.code,
                name: args.name,
                email: args.code + "@vnp.combo",
                active: true,
                password: args.password,
                roles: role > 0 ? [role] : [],
            }, opts);
            args.id = user.id;
        }
        return this._write(args, opts)
    }
}

module.exports = BtcPOS;