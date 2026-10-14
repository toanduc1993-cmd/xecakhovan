const core = require('template-core');
const fs = require('fs-extra'), 
      path = require('path');
const {printTemplateKey} = require('template-core/services/storage');
var ctrl = {};
const _actions = require('./auth');
const nav = new core.NavigationBuilder();
ctrl.printable = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE_PRINT_TEMPLATE);
        if (!fs.existsSync('/tmp/multer')){
            fs.mkdirSync('/tmp/multer');
        }
        let Enum = req.db.getModel('res.enum');
        let categories = await Enum.search([['category', '=', Enum.categories.PRINTABLE]]);
        
        res.render('system:resources/printable', {
            categories
        });
    } catch (e) {
        next(e)
    }
}

ctrl.get_print_template = async function(req, res, next){
    try {
        const Printable = req.db.getModel("res.printable");
        let m = await Printable.findById(req.query.id);
        const filename = `${m.name.toLowerCase()}-template-${m.id}${path.extname(m.template)}`;
        // XECA (ADR XK-0007): mẫu tải lên nằm trong app.storage (đĩa local hoặc object storage)
        const key = printTemplateKey(m.template);
        if (!key){
            return res.download(path.resolve(m.template), filename);
        }
        const stream = await req.db.app.storage.createReadStream(key);
        res.attachment(filename);
        stream.on('error', next);
        stream.pipe(res);
    } catch (error) {
        next(error);
    }
}

ctrl.printable_save = async function(req, res, next){
    try{
        req.required(_actions.MANAGE_PRINT_TEMPLATE)
        //save this model.
        let printable = req.db.getModel("res.printable", {user: req.user});
        let data = req.body;
        let dest = "assets/print-templates";
        data.definition = JSON.stringify(JSON.parse(data.definition));
        if (!data.id){
            data.template = "na";
        }
        let rs = await printable.write(data);
        data.template = dest;

        if (req.file){
            let ext = path.extname(req.file.originalname);
            if (ext != ".xlsx" && ext != ".xls"){
                throw new Error("Chỉ hỗ trợ file excel");
            }
            // XECA (ADR XK-0007): lưu qua app.storage và CHỜ ghi xong rồi mới cập nhật DB.
            // res_printable.template vẫn là assets/print-templates/<id>.<ext> (tương thích bản ghi cũ).
            let fullname = path.posix.join(data.template, rs.id + ext);
            await req.db.app.storage.put(printTemplateKey(fullname), {file: req.file.path});
            await fs.remove(req.file.path);
            await printable.write({id: rs.id, template: fullname});
        }

        res.json({message: "Thành công"});
    }catch(e){
        req.core.logger.error({err: e.message}, 'resources request error');
        res.status(500).json({message: e.message});
    }
}

ctrl.party = async function (req, res, next) {
    try {
        req.required(_actions.MANAGER);
        res.render('system:resources/party');
    } catch (e) {
        next(e)
    }
}

ctrl.quick_search = async function(req, res, next){
    try {
        let navigations = [];
        let navs = nav.search(req.query.q);
        for(let nav of navs){
            if (nav.url != '#' && (!nav.p || req.allowTo(nav.p))){
                navigations.push({
                    url: req._url(nav.url, nav.params), text: nav.text
                })
            }
        }
        res.json({
            navigations
        })
    } catch (error) {
        next(error);        
    }
}

module.exports = ctrl;
