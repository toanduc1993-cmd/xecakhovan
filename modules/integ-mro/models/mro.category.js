const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');
const MROClient = require('../../../services/mro_sudo');
const required = true;

class MROCategory extends Model {
    constructor(db){
        super("mro_category", {
            id: {pk: true,  datatype: DATATYPES.INTEGER, label: "ID Lilog"},
            mro_id: {datatype: DATATYPES.INTEGER, required: true, label: "ID MRO"},
            last_sync: {datatype: DATATYPES.TIMESTAMPTZ, required, label: "Đồng bộ lần cuối"},
            meta: {datatype: DATATYPES.JSONB, label: "Meta"},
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

    async get_client(){
        const Setting = this.db.getModel('res.setting');
        let config = await Setting.read_to_object('integ.mro');
        let client = new MROClient({
            url: config['integ.mro.url'],
            access_token: config['integ.mro.access_token'],
        });
        return client;
    }

    async create_category(id){
        let client = await this.get_client();
        const Category = this.db.getModel('product.category');
        const CategoryAttribute = this.db.getModel('product.category.attribute');
        let category = await Category.findById(id);
        let cat = {
            mro_id: 0,
            mro_parent_id: 0,
            name: category.name,
            attributes: [],
        }
        let attributes = await CategoryAttribute.search([['category_id', '=', category.id]], {
            includes: ['attribute_id'],
            fields: ['*', 'attribute_id.display_name']
        });
        cat.attributes = attributes.map(a => {
            return {
                name: a.attribute_id_display_name,
                is_filter_category: 1,
                is_filter_group: 1
            }
        });

        //parent id
        // no parent id
        // if (category.parent_id > 0){
        //     let parent_map = await this.first([['id', '=', category.parent_id]]);
        //     if (parent_map && parent_map.mro_id){
        //         cat.mro_parent_id = parent_map.mro_id;
        //     }
        // }
        await client.create_category(cat).then(async r => {
            cat.mro_id = r.id;
            return this._write({
                id: category.id,
                mro_id: r.id,
                message: "OK",
                last_sync: new Date(),
                meta: {
                    attributes: r.attributes
                }
            });
        }).catch(async e => {
            await this._write({
                id,
                mro_id: 0,
                message: e.message,
                last_sync: new Date()
            });
        });
        return cat;
    }

    async get_mro_id(id){
        try {
            let map = await this.first([['id', '=', id]]);
            if (map && map.mro_id > 0){
                return map;
            }
            return this.create_category(id);
        } catch (error) {
            throw error;
        }
    }

    pushAsync(forced){
        this.push(forced).catch(e => {
            this.log.error({stack: e.stack}, e.message);
        })
        return {
            message: "Sync started"
        }
    }
    async push(forced){
        const Setting = this.db.getModel('res.setting');
        let config = await Setting.read_to_object('integ.mro');
        let client = new MROClient({
            url: config['integ.mro.url'],
            access_token: config['integ.mro.access_token'],
        });
        //get a list of category that need to sync.
        let sql = `SELECT pc.*, mc.mro_id FROM product_category pc JOIN mro_category mc ON pc.id = mc.id WHERE mc.mro_id = 0 OR pc.updated_at > mc.last_sync OR message <> 'OK'`;
        if (forced == true){
            sql = `SELECT pc.*, mc.mro_id FROM product_category pc JOIN mro_category mc ON pc.id = mc.id`;
        }
        let rs = await this.pool.query(sql);
        let categories = rs.rows;

        let need_update_parent = [];
        const CategoryAttribute = this.db.getModel('product.category.attribute');
        for(let category of categories){
            let cat = {
                mro_id: category.mro_id,
                name: category.name,
                attributes: [],
            }
            //attributes
            let attributes = await CategoryAttribute.search([['category_id', '=', category.id]], {
                includes: ['attribute_id'],
                fields: ['*', 'attribute_id.display_name']
            });
            cat.attributes = attributes.map(a => {
                return {
                    name: a.attribute_id_display_name,
                    is_filter_category: 1,
                    is_filter_group: 1
                }
            });

            //parent id
            //no parent id
            // if (category.parent_id > 0){
            //     let parent_map = await this.first([['id', '=', category.parent_id]]);
            //     if (parent_map && parent_map.mro_id){
            //         cat.mro_parent_id = parent_map.mro_id;
            //     }else{
            //         cat.mro_parent_id = 0;
            //         category.mro_cat = cat;
            //         need_update_parent.push(category);
            //     }
            // }else{
            //     cat.mro_parent_id = 0;
            // }
            cat.mro_parent_id = 0;

            if (category.mro_id > 0){
                await client.update_category(cat).then(async r => {
                    await this._write({
                        id: category.id,
                        last_sync: new Date(),
                        message: "OK",
                        meta: {
                            attributes: r.attributes
                        }
                    });
                }).catch(async e => {
                    this.log.error({stack: e.stack, category}, e.message);
                    await this._write({
                        id: category.id,
                        message: e.message,
                        last_sync: new Date()
                    });
                });
            }else{
                await client.create_category(cat).then(async r => {
                    category.mro_id = r.id;
                    await this._write({
                        id: category.id,
                        mro_id: r.id,
                        message: "OK",
                        last_sync: new Date(),
                        meta: {
                            attributes: r.attributes
                        }
                    });
                }).catch(async e => {
                    this.log.error({stack: e.stack, category}, e.message);
                    await this._write({
                        id: category.id,
                        message: e.message,
                        last_sync: new Date()
                    });
                });
            }
        }
        for(let category of need_update_parent){
            let parent_map = await this.first([['id', '=', category.parent_id]]);
            if (parent_map){
                category.mro_cat.mro_parent_id = parent_map.mro_id;
                await client.update_category(category.mro_cat);
            }
        }
        this.log.info('categories synced');
        return true;
    }
}

module.exports = MROCategory;