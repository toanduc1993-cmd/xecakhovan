const core = require('template-core');
var ctrl = {};
const _actions = require('./auth');
ctrl.list = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE_SCHEDULE_TASKS);
        let model = req.db.getModel("sys.schedule");
        let statuses = Object.values(model.status);
        let status = {}
        for(let s of statuses){
            status[s.id] = s.text;
        }
        res.render('system:schedule', {
            intervals: Object.values(model.intervals),
            status,
        });
    } catch (e) {
        next(e)
    }
}

ctrl.sequence = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE_SEQUENCE);
        let model = req.db.getModel("sys.schedule");
        res.render('system:sequence', {
        });
    } catch (e) {
        next(e)
    }
}

module.exports = ctrl;
