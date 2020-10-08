const request = require('request');

function fetch(code){
    return new Promise((resolve, reject)=>{
        request({
            url: 'https://super-mro.com/api/v1/a/products/getbycode',
            method: 'POST',
            json: true,
            qs: {code}
        }, (err, response, body) => {
            if (err){
                reject(err);
            }else{
                resolve(body);
            }
        })
    })
}

async function execute(context){
    //for each product, update info from upstream
    try{
        let supplier = 0;
        for(let arg of context.args){
            if (arg && arg.indexOf('--supplier=') == 0){
                let p = arg.split('=');
                supplier = parseInt(p[1]);
                break;
            }
        }
        if (supplier > 0){
            //get all or in batch
            const ProductCrawlMap = context.db.getModel('product.crawlmap');
            const ProductPriceHistory = context.db.getModel('product.price.history');
            let min_id = 0;
            while(true){
                let products = await ProductCrawlMap.search(
                    [['supplier', '=', supplier], ['id', '>', min_id]], 
                    {offset: 0, limit: 1000, orderBy: 'id ASC'});

                if (products.length <= 0){
                    break;
                }

                for(let product of products){
                    if (product.id > min_id){
                        min_id = product.id;
                    }
                    let p = await fetch(product.source_id);
                    let price = await ProductPriceHistory.search([['product', '=', product.product], ['end_date', '=', null]]);
                    price = price[0];
                    if (price){
                        if (parseInt(p.price_raw) != price.price){
                            //insert and update
                            price.end_date = new Date();
                            await ProductPriceHistory.write(price);
                            await ProductPriceHistory.write({
                                product: product.product,
                                supplier,
                                price: parseInt(p.price_raw),
                                start_date: price.end_date
                            });
                        }
                    }else{
                        //does not have price yet, insert new.
                        await ProductPriceHistory.write({
                            product: product.product,
                            supplier,
                            price: parseInt(p.price_raw),
                            start_date: new Date()
                        });
                    }
                }
            }
            
        }
    }catch(e){
        //log?
    }
}

module.exports = {
    execute
}