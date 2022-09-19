const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const MROClient = require('../../../services/mro_sudo');
const required = true;

class MROManufacturer extends Model {
    constructor(db){
        super("mro_manufacturer", {
            id: {pk: true,  datatype: DATATYPES.INTEGER, label: "ID Lilog"},
            mro_id: {datatype: DATATYPES.INTEGER, required: true, label: "ID MRO"},
            last_sync: {datatype: DATATYPES.TIMESTAMPTZ, required, label: "Đồng bộ lần cuối"},
            message: {datatype: DATATYPES.STRING_LONG, label: "Message"},
        }, db)
    }
    async init(){
        await super.init();
        await this.pool.query(`CREATE UNIQUE INDEX idx_unique_mro_id ON ${this.tableName} (mro_id) WHERE mro_id > 0`)
    }

    permissions(){
        return {
            read: auth.MANAGE.id,
            write: auth.MANAGE.id,
            push: auth.MANAGE.id,
            pushAsync: auth.MANAGE.id,
        }
    }
    async write(args, opts={}){
        if (args.is_new){
            args.last_sync = new Date(1970, 1, 1);
        }
        return this._write(args, opts);
    }
    pushAsync(forced){
        this.push(forced).catch(e => {
            this.log.error(e.message);
        })
        return {
            message: "Sync started"
        }
    }

    async create_mfr(id){
        const Mfr = this.db.getModel('product.manufacturer');
        const man = await Mfr.findById(id);
        let client = await this.get_client();
        let cat = {
            mro_id: 0,
            name: man.name,
            sku: client.make_slug(man.name),
        }
        await client.create_mfr(cat).then(async r => {
            cat.mro_id = r.id;
            return this._write({
                id: man.id,
                mro_id: r.id,
                message: "OK",
                last_sync: new Date()
            });
        }).catch(async e => {
            await this._write({
                id: man.id,
                mro_id: 0,
                message: e.message,
                last_sync: new Date()
            });
        });
        return cat;
    }

    async get_mro_id(id){
        try {
            if (!id || id <= 0){
                return {
                    mro_id: null
                }
            }
            let map = await this.first([['id', '=', id]]);
            if (map && map.mro_id > 0){
                return map;
            }
            return this.create_mfr(id);
        } catch (error) {
            throw error;
        }
    }

    async get_client(){
        const Setting = this.db.getModel('res.setting');
        let config = await Setting.read_to_object('integ.mro');
        let client = new MROClient({
            url: config['integ.mro.url'],
            access_token: config['integ.mro.access_token'],
        });
        return client;
    }

    async push(forced){
        let client = await this.get_client();
        //get a list of category that need to sync.
        let sql = `SELECT pc.*, mc.mro_id FROM product_manufacturer pc JOIN mro_manufacturer mc ON pc.id = mc.id WHERE mc.mro_id = 0 OR pc.updated_at > mc.last_sync`;
        if (forced == true){
            sql = `SELECT pc.*, mc.mro_id FROM product_manufacturer pc JOIN mro_manufacturer mc ON pc.id = mc.id`;
        }
        let rs = await this.pool.query(sql);
        let manufacturers = rs.rows;

        for(let man of manufacturers){
            let cat = {
                mro_id: man.mro_id,
                name: man.name,
                sku: client.make_slug(man.name),
            }
            if (man.mro_id > 0){
                await client.update_mfr(cat).then(async r => {
                    await this._write({
                        id: man.id,
                        message: "OK",
                        last_sync: new Date()
                    });
                }).catch(async e => {
                    await this._write({
                        id: man.id,
                        message: e.message,
                        last_sync: new Date()
                    });
                });
            }else{
                await client.create_mfr(cat).then(async r => {
                    man.mro_id = r.id;
                    await this._write({
                        id: man.id,
                        mro_id: r.id,
                        message: "OK",
                        last_sync: new Date()
                    });
                }).catch(async e => {
                    await this._write({
                        id: man.id,
                        message: e.message,
                        last_sync: new Date()
                    });
                });
            }
        }
        this.log.info('manufacturers synced');
        return true;
    }
}

module.exports = MROManufacturer;