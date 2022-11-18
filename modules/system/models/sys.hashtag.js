const { Model, DATATYPES } = require('template-core').models;

class SysHashtag extends Model {
    constructor(db) {
        super("sys_hashtag", {
            id: { pk: true, datatype: DATATYPES.BIG_SERIAL, label: "ID" },
            oid: {datatype: DATATYPES.STRING, required: true, label: 'Object ID'},
            hashtag: {datatype: DATATYPES.STRING, required: true, label: "Hashtag"},
            hashtag_friendly: {datatype: DATATYPES.STRING, label: "Hashtag Friendly Display"},
            meta: {datatype: DATATYPES.JSONB, label: "meta"},
        }, db);
        this._unique = ['oid', 'hashtag'];
    }

    permissions() {
        return {
            read: true,
            suggest: true,
            delete: false
        }
    }

    async process(text, opts){
        if (typeof text !== 'string' || !text){
            return;
        }
        let tags = text.match(/#[^\s#]+/g);
        if (!tags || tags.length < 1){
            return;
        }
        let keys = tags.map(t => t.toLowerCase());
        let sql = `INSERT INTO ${this.tableName} (oid, hashtag, hashtag_friendly, meta) VALUES ($1, $2, $3, $4) ON CONFLICT (oid, hashtag) DO NOTHING`
        let client = opts._client || this.pool;
        //remove tags
        await client.query({
            text: `DELETE FROM ${this.tableName} WHERE oid=$1 AND hashtag != ALL($2)`,
            values: [opts.oid, keys]
        });
        for(let tag of tags){
            await client.query({
                text: sql,
                values: [opts.oid, tag.toLowerCase(), tag, opts.meta]
            })
        }
    }

    async suggest(query){
        let result = await this.pool.query({
            text: `SELECT DISTINCT hashtag_friendly FROM ${this.tableName} WHERE hashtag_friendly ILIKE $1 LIMIT 20`,
            values: ['#'+query+"%"]
        });
        return result.rows.map(r => r.hashtag_friendly);
    }

    async init(){
        await super.init();
        await this.pool.query("CREATE INDEX idx_sys_hashtag_hashtag ON sys_hashtag (hashtag_friendly)");
    }
}

module.exports = SysHashtag;