var ctrl = {};
const _actions = require('./auth');

ctrl.form = async function (req, res, next){
    try{
        const Trip = req.db.getModel("tp.trip", {user: req.user});
        let trip = null;
        if (req.query.id){
            trip = await Trip.findById(req.query.id);
        }
        req.required(_actions.TRIP, _actions.TRIP_VIEW);
        res.render('transport:trip/form', {
            statuses: Object.values(Trip.statuses),
            record: req.query.id,
        })
    }catch(e){
        next(e)
    }
}


module.exports = ctrl;
