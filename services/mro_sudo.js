const axios = require('axios');

var data = {
    "id": 6706,
    "category_id": 1765,
    "sku": "1B145",
    "name": "Kìm hàn điện kiểu Mỹ Asaki AK-2028 800A AAAAA",
    "image": "https://sudospaces.com/super-mro/2021/12/1b145-kim-han-dien-kieu-my-asaki-ak-2028-800a.jpg",
    "slide": [
      "https://sudospaces.com/super-mro/2021/12/1b145-kim-han-dien-kieu-my-asaki-ak-2028-800a.jpg"
    ],
    "slug": "kim-han-dien-kieu-my-asaki-ak-2028-800a",
    "price": 100300,
    "price_old": 203500,
    "brand_id": 52,
    "model_producer": "AK-2028",
    "page_catalog": null,
    "product_group_id": 0,
    "ship_weight": "",
    "origin": "Trung Quốc",
    "instock": 0,
    "status": 1,
    "attributes": [
      {
        "category_attribute_id": 7830,
        "value": ""
      },
      {
        "category_attribute_id": 7831,
        "value": ""
      },
      {
        "category_attribute_id": 7832,
        "value": "800A"
      },
      {
        "category_attribute_id": 7833,
        "value": ""
      },
      {
        "category_attribute_id": 7831,
        "value": ""
      }
    ]
  };
  
  var config = {
    method: 'put',
    url: 'http://supper-mro.chanh.de/api/products/6706',
    headers: { 
      'Authorization': 'Bearer WzJ85nzFDkZAfRz0pLLRT2ZIyWHYCgitCCYZMzLnGLP1CioPs6qiur79yESb', 
    },
    data
  };
  

class SudoMRO {
    constructor(config){
        this.opts = Object.assign({}, config);
        this._api = axios.create({
            baseURL: this.opts.url,
            headers: {
                'Authorization': 'Bearer '+this.opts.access_token,
            }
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
}

module.exports = SudoMRO;