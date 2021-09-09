const 
moment = require('moment');
const fs = require('fs-extra');

var ctrl = {};
ctrl.notifications = async function (req, res, next) {
    try {
        const Noti = req.db.getModel('sys.notification');
        let new_count = await Noti.count([['receiver', '=', req.user.id], ['is_read', '=', false]]);
        let notifications = await Noti.search([['receiver', '=', req.user.id]], {limit: 20});
        notifications.map(n => {
            if (n.meta && n.meta.url){
                n.target_url = req._url(n.meta.url.name, n.meta.url.params);
            }
            return n;
        })
        res.json({
            new_count,
            notifications,
        })
    } catch (e) {
        next(e)
    }
}

module.exports = ctrl;