const moment = require('moment');
const Client = require('../modules/warehouse/lib/kiotviet_client');

const setting = {
    read_to_object(){
        return {
            'kiotviet.api.login_url': 'https://id.kiotviet.vn/connect/token',
            'kiotviet.api.client_id': 'af991655-fecf-4f04-9ed1-72e1e3a8966a',
            'kiotviet.api.client_secret': 'B29101BFA24DCBCA1660DA7663A99FE082DAFF10',
            'kiotviet.api.host': 'https://public.kiotapi.com',
            'kiotviet.api.retailer': 'ibsdc',
        }
    }
}

const db = {
    getModel(){
        return setting;
    }
}

async function run(){
    let client = new Client(db);
    await client.init();
    //client.products({pageSize: 5}).then(console.log).catch(console.log);
    client.order_suppliers({status: 1}).then(console.log).catch(console.log);
}
run();
