const {Model, DATATYPES} = require('template-core').models;

class WebsitePage extends Model {
    constructor(db){
        super("website_page", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true},
            code: {datatype: "VARCHAR(50)", unique: true, required: true},
            description: {datatype: "VARCHAR(500)"},
            view: {datatype: "VARCHAR(300)", required: true},
            layout: {datatype: "integer", required: true}
        }, db)
        this.widgets = new Model("website_page_widget", {
            id: {pk: true, datatype: "serial"},
            ref: {datatype: "VARCHAR(100)"},
            module: {datatype: "VARCHAR(100)"},
            page_id: {datatype: "integer", required: true, relationship: {to: "website_page"}},
            view: {datatype: "VARCHAR(300)"},
            info: {datatype: "JSON", required: true}
        }, db)
    }
    async init(){
        await super.init();
        await this.widgets.init();
    }

    async sync(){
        await super.sync();
        await this.widgets.sync();
    }

    async write(args, options){
        let rs = await super.write(args, options);
        if (!args.widgets){
            args.widgets = [];
        }
        for(let i=0; i<args.widgets.length; i++){
            let data = args.widgets[i];
            data.info = JSON.stringify(data.info);
            data.page_id = rs.id;
            data.view = args.view;
            let r = await this.widgets.write(args.widgets[i], {});
        }
        return rs;
    }
    async read(domains, options){
        let records = await super.search(domains, options);
        for(let i=0; i<records.length; i++){
            records[i].widgets = await this.widgets.search([['page_id', '=', records[i].id], ['view', '=', records[i].view]], {});
        }
        return records;
    }
}

module.exports = WebsitePage;