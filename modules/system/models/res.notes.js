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
    write(args, opts){
        args.who = this.user.party_id;
        return super.write(args, opts);
    }
}

module.exports = ResNotes;