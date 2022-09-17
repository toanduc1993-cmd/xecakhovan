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
    async update_product(product){
        try {
            let res = await this._api.get('/api/products/' + product.id);
            if (res.data.success == true){
                let _product = Object.assign(res.data.data, product);
                try {
                    delete _product.product_group_id;
                    res = await this._api.put('/api/products/' + product.id, _product);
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
}

module.exports = SudoMRO;