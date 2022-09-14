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

    async products(params){
        try {
            let res = await this._api.get('/api/products', {params});
            if (res.data.success == true){
                return res.data.data;
            }
            throw new Error('failed to get products');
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
            throw new Error('failed to get products');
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
            throw new Error('failed to get products');
        } catch (error) {
            throw error;
        }
    }

    async _put(url, data){
        return new Promise((resolve, reject) => {
            this._api.put(url, data).then(resolve).catch(reject);
        })
    }
    async _post(url, data){
        return new Promise((resolve, reject) => {
            this._api.post(url, data).then(resolve).catch(reject);
        })
    }
    async update_product(product){
        try {
            let res = await this._api.get('/api/products/' + product.id);
            if (res.data.success == true){
                let _product = Object.assign(res.data.data, product);
                try {
                    delete _product.product_group_id;
                    res = await this._put('/api/products/' + product.id, _product);
                } catch (error) {
                    throw error;
                }
                return res.data.data;
            }
            throw new Error('failed to get products');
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
                    res = await this._api.put('/api/orders/' + order.id, _order);
                    core.current_app.logger.debug(res.data, 'mro reponse');
                } catch (error) {
                    throw error;
                }
                return res.data.data;
            }
            throw new Error('failed to read orders');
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
            let res = await this._api.post('/api/product_categories', {
                parent_id: cat.mro_parent_id,
                name: cat.name,
                slug: this.make_slug(cat.name),
                status: 1,
                attributes: cat.attributes
            });
            core.current_app.logger.debug(res.data, 'mro reponse');
            if (res.data.success == true){
                return res.data.data;
            }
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
                    slug: this.make_slug(cat.name),
                    id: cat.mro_id,
                    parent_id: cat.mro_parent_id,
                    status: mro_cat.status, //keep status from mro.
                    attributes: cat.attributes.map(a => {
                        let mro_attribute = mro_cat.attributes.find(at => compare(at.name, a.name));
                        return Object.assign({}, mro_attribute, {name: a.name});
                    })
                }
                core.current_app.logger.debug(category, 'request mro');
                res = await this._put('/api/product_categories/' + cat.mro_id, category);
                core.current_app.logger.debug(res.data, 'mro reponse');
                return res.data.data;
            }
            throw new Error('failed to read category');
        } catch (error) {
            throw error;
        }
    }
}

module.exports = SudoMRO;