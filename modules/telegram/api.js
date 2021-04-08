const core = require('template-core'), 
stringify = require('csv-stringify'),
moment = require('moment');
const got = require('got');

async function send_message(token, message){
    try {
        const resp = await got.post(`https://api.telegram.org/bot${token}/sendMessage`, {
            json: message
        }).json();
        return resp;
    } catch (error) {
        throw error;
    }
}
async function answer_callback(token, message){
    try {
        const resp = await got.post(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
            json: message
        }).json();
        return resp;
    } catch (error) {
        throw error;
    }
}

var ctrl = {
    callback: async (req, res, next) => {
        let Settings = req.db.getModel('res.setting');
        let callback_token = await Settings.readStr('sys.telegram.callback_token');
        if (req.params.token != callback_token){
            return res.send('');
        }

        let token = await Settings.readStr('sys.telegram.token');
        if (req.body.message){
            console.log(req.body.message);
            for(let entity of req.body.message.entities){
                if (entity.type == 'bot_command'){
                    
                }
            }
        }else if (req.body.callback_query){
            //handle button click.
            let query = req.body.callback_query;
            console.log(query);
            answer_callback(token, {callback_query_id: query.id});
        }
        res.send("True");
    }
};

module.exports = ctrl;
