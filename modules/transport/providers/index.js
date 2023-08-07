
const providers = {
    'vge': require('./vge'),
    'vge': require('./vge'),
    'vge': require('./vge'),
    'vge': require('./vge'),
}

module.exports = {
    list: function(){
        return [
            {id: 'vge', text: 'VGE'},
            {id: 'grab', text: 'Grab'},
            {id: 'general', text: 'General'},
        ]
    },
    create(model){
        const Provider = require('./' + model.provider);
        let p = new Provider(model.config);
        p.id = model.id;
        return p;
    }
}