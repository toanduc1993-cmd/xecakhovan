var ctrl = {};
const _actions = require('./auth');

ctrl.form = async function (req, res, next){
    try{
        const Trip = req.db.getModel("tp.trip", {user: req.user});
        const Setting = req.db.getModel('res.setting');
        let trip = null;
        if (req.query.id){
            trip = await Trip.findById(req.query.id);
        }
        let mapsKey = '';
        let apiKey = '';
        try {
            const goongEnabled = await Setting.readStr('goong.enabled');
            if (goongEnabled === 'true') {
                try { mapsKey = await Setting.readStr('goong.maptiles_key') || ''; } catch(e) {}
                try { apiKey = await Setting.readStr('goong.api_key') || ''; } catch(e) {}
            }
        } catch(e) {}
        req.required(_actions.TRIP, _actions.TRIP_VIEW);
        res.render('transport:trip/form', {
            statuses: Object.values(Trip.statuses),
            record: req.query.id,
            mapsKey,
            apiKey,
        })
    }catch(e){
        next(e)
    }
}


ctrl.arrange = async function(req, res, next){
    try{
        req.required(_actions.TRIP);
        res.render('transport:trip/arrange');
    }catch(e){
        next(e);
    }
}

module.exports = ctrl;
