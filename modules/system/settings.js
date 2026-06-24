// const saga = require('../../saga'),
//     db = saga.db,
//     schema = db.schemas,
//     auth = saga.auth;
const core = require('template-core'), 
schemas = core.schemas;

const _ = require('lodash');
const ACTIONS = require('./auth');
const sys_setting = {
    "additionalProperties": false,
    properties: {
        auto_confirm_full: { type: "string" },
        auto_confirm_partial: { type: "string" },
        auto_confirm_full_delay: { type: "integer", minimum: 0 },
        auto_confirm_partial_delay: { type: "integer", minimum: 0 },
        note_mod_limit: { type: "integer", minimum: 0 }
    }
}
//schemas.add("sys_setting", sys_setting);

var ctrl = {
    dashboard_apps: [],
};
ctrl.home = function (req, res, next) {
    apps = ctrl.dashboard_apps.filter(a => req.allowTo(a.auth));
    res.render('system:dashboard', {
        apps,
        show_dashboard: req.allowTo(ACTIONS.DASHBOARD),
        can_create_announcement: req.allowTo(ACTIONS.MANAGER),
    });
}

ctrl.settings_tech = function (req, res, next) {
    res.render('system:settings_tech', {
    });
}

ctrl.settings = async function (req, res, next) {
    try {
        req.core.logger.debug({method: req.method}, 'settings request');
        if (req.body && req.body.id){
            // Gate bằng quyền "Cài đặt" (model_settings_write) — quyền chuẩn cho lưu setting.
            // Trước đây dùng `${item.module}_manage` (id quyền không tồn tại: transport→tp_manage,
            // route→rt_manage...) nên chỉ admin lưu được → fix để đúng quyền + cấp được cho role.
            req.required(ACTIONS.SETTINGS);
            let setting = req.db.getModel('res.setting');
            let item = await setting.findById(req.body.id);
            if (!item) throw new Error(`Setting không tồn tại: ${req.body.id}`);
            let rs = await setting.write({id: req.body.id, _value: req.body.value});
            res.json({ok: true, message: 'Thành công', result: rs});
        }else{
            res.render('system:settings', {});    
        }
    } catch (e) {
        next(e);
    }
}

ctrl.update_grant = async function (req, res, next) {
    try {
        req.required(ACTIONS.SETTING_ROLES);
        let role = {
            id: req.body.id,
            granted: req.body.grant
        }
        
        var r = await db.portal.roles.grant(role.id, role.granted);
        res.json({ message: "Thành công.", data: r });
    } catch (e) {
        res.status(500).json(e);
    }
}

ctrl.get_roles = async function (req, res, next) {
    try {
        req.required(ACTIONS.SETTING_ROLES);
        var r = await db.portal.roles.add(role);
        res.json({ message: "Thành công.", data: r });
    } catch (e) {
        res.status(500).json(e);
    }
}

ctrl.info = async function (req, res, next){
   const pkg = require('../../package');
   res.render('system:info', {
    info: {
        lilog: pkg.version,
        node: process.versions.node,
    }
   })
}

module.exports = ctrl;
