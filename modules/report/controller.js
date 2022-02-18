const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');

ctrl.startpage = async function (req, res, next) {
    try {
        req.required(_actions.VIEW);

        const Basic = req.db.getModel('rp.basic');
        const groups = await Basic.groups();

        res.render('report:basic/list', {groups: groups.map(g => g.group_label).filter(g => !!g)});
    } catch (e) {
        next(e)
    }
}

ctrl.import = async function(req, res, next){
    try{
        let Model = req.db.getModel(req.query.model);
        if (!fs.existsSync('/tmp/multer')){
            fs.mkdir('/tmp/multer', () => {});
        }
        return res.render('system:import', {
            model: req.query.model,
            columns: Model.importable_fields()
        })
    }catch(e){
        next(e);
    }
}
module.exports = ctrl;
