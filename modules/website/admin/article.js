const core = require('template-core');
var ctrl = {};
const _actions = require('./auth'), 
utils = require('./utils');

ctrl.category = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE_ARTICLE);
        res.render('website:article/category', {
        })
    } catch (e) {
        next(e)
    }
}

ctrl.list = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE_ARTICLE);
        if (req.query.id){
            let data = {
                record_id: req.query.id,
                category: req.query.cat
            }
            if (req.query.id > 0){
                let Article = req.db.getModel("website.article");
                let article = await Article.findById(req.query.id);
                data.category = article.category;
            }
            res.render('website:article/form', data);
        }else{
            let data = {
                title: 'Bài viết'
            }
            if (req.query.cat){
                let Category = req.db.getModel('website.article.category');
                let cat = await Category.findById(req.query.cat);
                data.title = cat.name;
                data.category = cat.id;
            }

            res.render('website:article/list', data);
        }
        
    } catch (e) {
        next(e)
    }
}

module.exports = ctrl;
