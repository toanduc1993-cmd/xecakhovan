const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
class UserPreference extends Model {
    constructor(db){
        super("account_preference", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            userid: {datatype: DATATYPES.INTEGER, required, label: 'User', relationship: {model: 'user', ondelete: 'CASCADE'}},
            pkey: {datatype: DATATYPES.STRING, required, label: 'Key'},
            pvalue: {datatype: DATATYPES.STRING_LONG, required, label: 'Value'},
        }, db);
    }

    permissions(){
        return {
            update: true,
            accept_telegram: true,
        }
    }
    async accept_telegram(accept){
        let pref = await this.first([['userid', '=', this.user.id], ['pkey', '=', 'telegram_registering']]);
        if (pref){
            if (accept){
                let parts = pref.pvalue.split(':').map(p => p.trim());
                if (parts[0]){
                    await this.update([{pkey: 'telegram_id', pvalue: parts[0]}]);
                }else{
                    throw new Error('Invalid data');
                }
            }
            pref.pvalue = '0';
            return await this.write(pref);
        }else{
            throw new Error('No request found');
        }
    }
    async write(args, opts){
        let pref = await this.first([['userid', '=', args.userid], ['pkey', '=', args.pkey]]);
        if (pref){
            args.id = pref.id;
        }else{
            delete args.id;
        }
        return super.write(args, opts);
    }
    async update(prefs){
        for(let pref of prefs){
            pref.userid = this.user.id;
            await this.write(pref);
        }
        return true;
    }
}

module.exports = UserPreference;