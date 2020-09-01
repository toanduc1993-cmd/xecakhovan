const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class ArticleCategory extends Model {
    constructor(db){
        super("website_article_category", {
            id: {pk: true, datatype: "serial"},
            name: {datatype: "VARCHAR(100)", required: true},
            code: {datatype: "VARCHAR(50)", unique: true, required: true},
            parent_id: {datatype: "integer", relationship: {to: 'website_article_category'}},
            ordering: {datatype: DATATYPES.INTEGER}
        }, db)
    }

    permissions(){
        return {
            tree: true,
            list: true,
            write: auth.MANAGE_ARTICLE.id
        }
    }
    async write(args, options){
        if (args.parent_id == "" || args.parent_id == 0){
            delete args.parent_id;
        }
        let rs = await super.write(args, options);
        return rs;
    }
    async tree(){
        let all = await this.search([], {orderBy: 'ordering ASC'});
        for(let c of all){
            c.children = all.filter(child => child.parent_id == c.id);
        }
        function descendant(node){
            let ids = node.children.map(c => c.id);
            for(let child of node.children){
                ids = ids.concat(descendant(child));
            }
            return ids;
        }
        for(let c of all){
            c.descendant = descendant(c);
        }
        return all.filter(c => !c.parent_id);
    }

    async search(domains, options){
        let records = await super.search(domains, options);
        if (options && options.path === true){
            function ancestor(parent, prefix){
                let items = records.filter(r => r.parent_id == parent);
                for(let item of items){
                    item.ancestor_path = prefix;
                    item.fullpath = [prefix, item.name].filter(r => r != "").join(" » ")
                    ancestor(item.id, item.fullpath);
                }
            }
            ancestor(null, "");
        }
        return records;
    }

    list(domains, options){
        return this.search(domains, {path: true});
    }
}

module.exports = ArticleCategory;