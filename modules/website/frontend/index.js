const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

var root = {
    id: 'website-frontend',
    prefix: "/",
    name: 'Website Frontend',
    permissions: null,
    startpage: '#',
    router: core.Router()
};

var rt = new RouteBuilder(root.prefix);
root.router.use(async function(req, res, next){
    try {
        //find page by code
        let pageCode = req.path;
        if (pageCode == "" || pageCode == "/") {
            pageCode = "/"
        }else{
            if (pageCode[0] != '/'){
                pageCode = "/" + pageCode;
            }
            if (pageCode[pageCode.length - 1] == "/"){
                pageCode = pageCode.substr(0, pageCode.length - 1);
            }
        }
        let model = req.core.db.getModel('website.page');
        let pages = await model.read([['code', '=', pageCode]]);
        if (pages.length == 0){
            return next();
        }
        let page = pages[0];
        let widgets = page.widgets;
        let data = {};
        if (page.layout){
            let layout = await model.read([['id', '=', page.layout]]);
            let layoutWidgets = layout.widgets;
            for(let i=0; i<layoutWidgets.length; i++){
                data[layoutWidgets[i].ref] = layoutWidgets[i].info;
            }
        }
        //some other info, like metadata, SEO, etc
        data.pageName = page.name;
        data.pageDesc = page.description;
        for(let i=0; i<widgets.length; i++){
            //some widgets need some preprocess to get data instead of direct return
            //ex: widgets for listing articles, products, etc...
            data[widgets[i].ref] = widgets[i].info;
        }
        res.render(page.view, data);
    } catch (error) {
        next(error);
    }
})
// const controller = require('./controller');
// rt.get('website-page-view', '/', controller.view);

rt.build(root.router);

module.exports = root;