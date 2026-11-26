

module.exports = {
    list: function(){
        return [
            {id: 'vge', text: 'VGE'},
            {id: 'grab', text: 'Grab'},
            {id: 'general', text: 'General'},
            {id: 'xeca', text: 'XECA Kho vận'},
        ]
    },
    create(model){
        const Provider = require('./' + model.provider);
        let p = new Provider(model.config);
        p.id = model.id;
        return p;
    }
}