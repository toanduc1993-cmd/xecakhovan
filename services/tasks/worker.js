const kue = require('kue'),
db = require('../db/context'),
logger = require('../controllers/services/logger'),
config = require('../config');

var log = logger.get("tasks");

var queue = kue.createQueue();
db.portal.connect(config.database.portal).then(() => {
    log.info("Start queue worker");
    queue.process('autoconfirmorder', (job, done) => {
        db.order().update_status(job.data.order, job.data.status).then(o => {
            log.info("tu_dong_xac_nhan", {order: o.code, status: o.status});
            done();
        }).catch(e => {
            console.log(e);
            log.error("tu_dong_xac_nhan_failed", e);
            done(e);
        });
    })
}).catch(e => {
    console.error("cannot connect to database");
    console.error(e);
});