const { Model, DATATYPES } = require('template-core').models;
const marked = require('marked');

class ResNotes extends Model {
    constructor(db) {
        super("res_notes", {
            id: { pk: true, datatype: "serial" },
            oid: {datatype: DATATYPES.STRING, required: true, label: 'Object ID'},
            content: {datatype: DATATYPES.TEXT, label: 'Nội dung'},
            who: {datatype: DATATYPES.INTEGER, required: true, label: 'User', relationship: {model: 'res.party', ondelete: 'CASCADE'}},
        }, db)
    }

    permissions() {
        return {
            read: true,
            write: true,
            delete: false
        }
    }

    async init(){
        await super.init();
        await this.pool.query("CREATE INDEX idx_res_notes_oid ON res_notes (oid)");
    }

    async search(domains, opts){
        let results = await super.search(domains, opts);
        for(let result of results){
            if (result.content){
                result.html = marked(result.content);
            }else{
                result.html = '';
            }
        }
        return results;
    }
    beforeUpdate(model, args){
        throw new Error('Không được chỉnh sửa');
    }
    async write(args, opts){
        args.who = this.user.party_id;
        let rs = await super.write(args, opts);
        
        //lets find mentions
        const reg = /\(\/profile\/(\d+)\?r=mention\)/gm
        let users = new Set();
        let match;
        while((match = reg.exec(args.content)) !== null){
            users.add(parseInt(match[1]));
        }
        if (users.size > 0){
            const User = this.db.getModel('user');
            const Noti = this.db.getModel('sys.notification');
            const message = `${this.user.name} nhắc đến bạn trong một trao đổi.`;
            async function noti(id){
                try {
                    let user = await User.findById(id);
                    let r = await Noti.write({
                        message,
                        receiver: user.id,
                        is_read: false,
                        target_url: args.ref_url,
                        meta: {
                            model: 'res.note',
                            from_oid: rs.id
                        }
                    })
                } catch (error) {
                }
            }
            for(let userid of users.values()){
                noti(userid);
            }
        }
        return rs;
    }
}

module.exports = ResNotes;