const axios = require('axios');
const core = require('template-core');

class SudoMRO {
    constructor(config){
        this.opts = Object.assign({}, config);
        this._api = axios.create({
            baseURL: this.opts.url,
            headers: {
                'Authorization': 'Bearer '+this.opts.access_token,
            },
            validateStatus: function (status) {
                return status >= 200 && status < 300 || status == 422; // default
            },
        });
    }

    static async create_instance(db){
        const Setting = db.getModel('res.setting');
        let config = await Setting.read_to_object('integ.mro');
        return new SudoMRO({
            url: config['integ.mro.url'],
            access_token: config['integ.mro.access_token'],
        });
    }

    async products(params){
        try {
            let res = await this._api.get('/api/products', {params});
            if (res.data.success == true){
                return res.data.data;
            }
            throw new Error(res.data.message);
        } catch (error) {
            throw error;
        }
    }

    async orders(params){
        try {
            let res = await this._api.get('/api/orders', {params});
            if (res.data.success == true){
                return res.data.data;
            }
            throw new Error(res.data.message);
        } catch (error) {
            throw error;
        }
    }

    async product(id){
        try {
            let res = await this._api.get('/api/products/' + id);
            if (res.data.success == true){
                return res.data.data;
            }
            throw new Error(res.data.message);
        } catch (error) {
            throw error;
        }
    }

    async _put(url, data){
        let rs = await this._api.put(url, data);
        core.current_app.logger.debug({
            url, res: rs.data, req: data
        }, 'mro reponse');
        return rs;
    }
    async _post(url, data){
        try {
            let rs = await this._api.post(url, data);
            core.current_app.logger.debug({
                url, res: rs.data, req: data
            }, 'mro reponse');    
            return rs;
        } catch (error) {
            let res = error.response ? error.response.data : {message: error.message};
            core.current_app.logger.error({url, req: data, res});
            throw new Error(res.message || error.message);
        }
    }

    async create_product(cat){
        try {
            let p = Object.assign({
                status: 1,
                product_group_id: 0, //?
                ship_number: 1, //no sync
                sell_number: 1, //no sync
                packing_number: 1, //no sync
                ship_weight: "",
                instock: 1,
                slide: [""],
            }, cat);
            p.slug = this.make_slug(cat.name);

            let res = await this._post('/api/products', p);
            if (res.data.success == true){
                return res.data.data;
            }
            throw new Error(res.data.message);
        } catch (error) {
            throw error;
        }
    }

    async update_product(product){
        try {
            let res = await this._api.get('/api/products/' + product.mro_id);
            core.current_app.logger.debug(res.data, 'mro reponse');
            if (res.data.success == true){
                let _product = Object.assign(res.data.data, product);
                try {
                    delete _product.product_group_id;
                    res = await this._put('/api/products/' + product.mro_id, _product);
                } catch (error) {
                    throw error;
                }
                return res.data.data;
            }
            throw new Error(res.data.message);
        } catch (error) {
            throw error;
        }
    }

    async update_order(order){
        try {
            let res = await this._api.get('/api/orders/' + order.id);
            if (res.data.success == true){
                let _order = Object.assign(res.data.data, order);
                try {
                    res = await this._put('/api/orders/' + order.id, _order);
                } catch (error) {
                    throw error;
                }
                return res.data;
            }
            throw new Error(res.data.message);
        } catch (error) {
            throw error;
        }
    }
    make_slug(alias) {
        var str = alias;
        str = str.toLowerCase();
        str = str.replace(/à|á|ạ|ả|ã|â|ầ|ấ|ậ|ẩ|ẫ|ă|ằ|ắ|ặ|ẳ|ẵ/g,"a"); 
        str = str.replace(/è|é|ẹ|ẻ|ẽ|ê|ề|ế|ệ|ể|ễ/g,"e"); 
        str = str.replace(/ì|í|ị|ỉ|ĩ/g,"i"); 
        str = str.replace(/ò|ó|ọ|ỏ|õ|ô|ồ|ố|ộ|ổ|ỗ|ơ|ờ|ớ|ợ|ở|ỡ/g,"o"); 
        str = str.replace(/ù|ú|ụ|ủ|ũ|ư|ừ|ứ|ự|ử|ữ/g,"u"); 
        str = str.replace(/ỳ|ý|ỵ|ỷ|ỹ/g,"y"); 
        str = str.replace(/đ/g,"d");
        str = str.replace(/!|@|%|\^|\*|\(|\)|\+|\=|\<|\>|\?|\/|,|\.|\:|\;|\'|\"|\&|\#|\[|\]|~|\$|_|`|-|{|}|\||\\/g," ");
        str = str.replace(/ + /g," ");
        str = str.trim();
        str = str.replace(/ /g, '-');
        return str;
    }
    async create_category(cat){
        try {
            let res = await this._post('/api/product_categories', {
                parent_id: cat.mro_parent_id,
                name: cat.name,
                slug: this.make_slug(cat.name),
                status: 1,
                attributes: cat.attributes
            });
            core.current_app.logger.info(res.data, 'sudo response');
            if (res.data.success == true){
                return res.data.data;
            }
            core.current_app.logger.error({ response: res.data, cat}, 'create category failed');
            throw new Error('failed to create category');
        } catch (error) {
            throw error;
        }
    }

    async update_category(cat){
        try {
            let res = await this._api.get('/api/product_categories/' + cat.mro_id);
            function compare(a, b){
                if (!a || !b) return false;
                return a.trim().toLowerCase() == b.trim().toLowerCase();
            }
            if (res.data.success == true){
                let mro_cat = res.data.data;
                let category = {
                    name: cat.name,
                    slug: mro_cat.slug,
                    id: cat.mro_id,
                    //parent_id: cat.mro_parent_id,
                    parent_id: mro_cat.parent_id,
                    status: mro_cat.status, //keep status from mro.
                    attributes: cat.attributes.map(a => {
                        let mro_attribute = mro_cat.attributes.find(at => compare(at.name, a.name));
                        return Object.assign({}, mro_attribute, {name: a.name});
                    })
                }
                core.current_app.logger.debug(category, 'request mro');
                res = await this._put('/api/product_categories/' + cat.mro_id, category);
                if (res.data.success == true){
                    return res.data.data;
                }else{
                    core.current_app.logger.error({ response: res.data, category}, 'update category failed');
                    throw new Error(res.data.message);
                }
            }
            throw new Error(res.data.message);
        } catch (error) {
            throw error;
        }
    }

    async create_mfr(cat){
        try {
            let res = await this._post('/api/brands', {
                name: cat.name,
                slug: this.make_slug(cat.name),
                sku: cat.sku,
                status: 1,
                order: 99999,
                image: null,
            });
            if (res.data.success == true){
                return res.data.data;
            }
            throw new Error(res.data.message);
        } catch (error) {
            throw error;
        }
    }

    async update_mfr(cat){
        try {
            let res = await this._api.get('/api/brands/' + cat.mro_id);
            function compare(a, b){
                if (!a || !b) return false;
                return a.trim().toLowerCase() == b.trim().toLowerCase();
            }
            if (res.data.success == true){
                let mro_cat = res.data.data;
                let category = {
                    id: cat.mro_id,
                    slug: mro_cat.slug, //keep slug
                    status: mro_cat.status, //keep status from mro.
                    order: mro_cat.order,
                    image: mro_cat.image,
                    name: cat.name,
                    sku: cat.sku,
                }
                core.current_app.logger.debug(category, 'request mro');
                res = await this._put('/api/brands/' + cat.mro_id, category);
                return res.data.data;
            }
            throw new Error(res.data.message);
        } catch (error) {
            throw error;
        }
    }
}

module.exports = SudoMRO;