const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

const p = require('./auth');
var root = {
    id: 'website',
    prefix: "/admin/website",
    name: 'Website',
    permissions: p,
    startpage: 'website-pages',
    router: core.Router(),
    models: ['website.page', 'website.article.category', 'website.article']
};

/**
 * TODO: navigation are currently shared among all instances
 */
var nav_base = [
    { parent: 'root', id: 'website-pages', url: 'website-pages', text: 'Pages', p: p.MANAGE_USER,},
    {parent: 'root', id: 'website-article', url: '#', text: 'Articles', p: p.MANAGE_ARTICLE},
    {parent: 'website-article', id: 'website-article-category', url: 'website-article-category', text: 'Danh mục', p: p.MANAGE_ARTICLE},
]
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
root.router.use(core.auth.authenticated);
root.router.use(async function(req, res, next){
    try{
        let Category = req.db.getModel('website.article.category');
        let categories = await Category.search([['parent_id', '=', 'NULL']]);
        var _nav = new NavigationBuilder();
        _nav.register(nav_base);
        for(let cat of categories){
            _nav.register({
                parent: 'website-article', 
                id: 'website-article-' + cat.id,
                url: 'website-article', 
                params: {cat: cat.id}, text: cat.name, p: p.MANAGE_ARTICLE});
        }
        res.locals.moduleNavigations = _nav.build(req);    
    }catch(e){
        res.locals.moduleNavigations = nav.build(req);
    }
    res.locals.moduleName = 'Website';
    next();    
})

const controller = require('./controller');
rt.get('website-pages', '/pages', controller.list);

const article = require('./article');
rt.get('website-article-category', '/articles/category', article.category);
rt.get('website-article', '/articles', article.list)

rt.build(root.router);
nav.register([
    { 
        parent: 'root', 
        id: 'website-pages',
        url: 'website-pages', 
        text: 'Pages', 
        p: p.MANAGE_USER,
    },
    {parent: 'root', id: 'website-article', url: '#', text: 'Articles', p: p.MANAGE_ARTICLE},
    {parent: 'website-article', id: 'website-article-category', url: 'website-article-category', text: 'Danh mục', p: p.MANAGE_ARTICLE},
    {parent: 'website-article', id: 'website-article-list', url: 'website-article', text: 'Bài viết', p: p.MANAGE_ARTICLE},
])

module.exports = root;