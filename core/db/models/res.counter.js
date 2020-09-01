const {Model, DATATYPES} = require('./base');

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
        //TODO: how to remove unused sequence
        //store list of sequence and expired time somewhere. and periodcally check and cleanup.
        let _start = start || 1;
        let sql = `CREATE SEQUENCE IF NOT EXISTS ${prefix} INCREMENT BY ${step} START ${_start}`;
        await this.pool.query(sql);
        let seq = await this.pool.query(`SELECT nextval('${prefix}')`);
        return seq.rows[0].nextval;
    }
}

module.exports = ResourceCounter;