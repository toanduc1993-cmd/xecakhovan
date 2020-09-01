const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class Article extends Model {
    constructor(db){
        let category = db.getModel('website.article.category');
        super("website_article", {
            id: {pk: true, datatype: "serial"},
            title: {datatype: "VARCHAR(250)", required: true},
            body: {datatype: DATATYPES.TEXT, required: true},
            image: {datatype: DATATYPES.STRING},
            category: {datatype: DATATYPES.INTEGER, relationship: {model: category}, required: true},
            author: {datatype: DATATYPES.STRING},
            status: {datatype: DATATYPES.SMALLINT, required: true},
            publish_date: {datatype: DATATYPES.TIMESTAMPTZ},
            meta_description: {datatype: DATATYPES.STRING},
            meta_keywords: {datatype: DATATYPES.STRING}
        }, db)
    }

    permissions(){
        return {
            write: auth.MANAGE_ARTICLE.id
        }
    }
}

module.exports = Article;