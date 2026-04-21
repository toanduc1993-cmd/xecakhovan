const {Model} = require('./base');

class ResourceCounter extends Model {
    constructor(db){
        super("res_counter", {
        }, db)
    }
    permissions(){
        return {
        }
    }
    init(){ return; }
    sync(){ return; }
    async next(prefix, start, step, lifetime){
        if (!/^[a-zA-Z0-9_.:]+$/.test(prefix)) {
            throw new Error(`Invalid sequence prefix: ${prefix}`);
        }
        const _start = start || 1;
        const sql = `CREATE SEQUENCE IF NOT EXISTS ${prefix} INCREMENT BY ${step} START ${_start}`;
        await this.pool.query(sql);
        const seq = await this.pool.query(`SELECT nextval('${prefix}')`);
        return seq.rows[0].nextval;
    }
}

module.exports = ResourceCounter;