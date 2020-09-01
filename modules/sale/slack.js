const bent = require('bent');

class Slack{
    constructor(db){
        if(process.env.NODE_APP_INSTANCE !== '0'){
            //this is not the main process, doing nothing.
            return;
        }

        this.db = db;
        this.channel = 'sale.order:web.new';
        let that = this;
        const listener = (channel, message) => {
            if (channel == that.channel){
                try{
                    let data = JSON.parse(message);
                    that.post(`New order: ${data.code}`)
                }catch(e){
                    console.log(e);
                }
            }
        }
        this.db.on('message', listener);
        this.db.subscribe(this.channel);
        this.setting = this.db.getModel('res.setting');
    }

    async post(message){
        try{
            let url = await this.setting.readStr('sale.slack.order');
            if (!url)
                return;
            const post = bent('POST', 'string', {"Content-type": 'application/json'});
            await post(url, {text: message});
        }catch(e){
            console.log(e);
        }
    }
}

module.exports = Slack;