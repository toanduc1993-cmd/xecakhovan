const {Model, DATATYPES} = require('template-core').models;
const moment = require('moment');
const auth = require('../auth');
const cron = require('cron-parser');

class ScheduledTask extends Model {
    constructor(db){
        super("sys_schedule", {
            id: {pk: true, datatype: "serial"},
            task: {datatype: DATATYPES.STRING_LONG, required: true}, //script
            name: {datatype: DATATYPES.SHORT_STRING, required: true},
            repeat: {datatype: DATATYPES.BOOLEAN, required: true},
            cron_string: {datatype: DATATYPES.STRING_LONG, required: true, label: "Cron String"},
            start_date: {datatype: DATATYPES.TIMESTAMPTZ, required: true},
            last_run: {datatype: DATATYPES.TIMESTAMPTZ},
            next_run: {datatype: DATATYPES.TIMESTAMPTZ},
            status: {datatype: DATATYPES.INTEGER, required: true},
        }, db);
        this.name = "sys.schedule";

        this.intervals = {
            MINUTES: {id: "minute", text: "Phút"},
            HOURS: {id: "hour", text: "Giờ"},
            DAYS: {id: "day", text: "Ngày"},
            WEEKS: {id: "week", text: "Tuần"},
            MONTHS: {id: "month", text: "Tháng"},
        }

        this.status = {
            READY: {id: 1, text: "Ready"},
            RUNNING: {id: 2, text: "Running"},
            COMPLETED: {id: 3, text: "Completed"},
            DISABLED: {id: 4, text: "Disabled"},
        }
    }
    permissions(){
        return {
            read: true,
            write: auth.MANAGER.id
        }
    }
    acquire(task){
        return super.write({
            id: task.id,
            status: this.status.RUNNING.id
        }, {
            domains: [['status', '=', this.status.READY.id]]
        });
    }
    due_tasks(){
        return this.search([['status', '=', this.status.READY.id], ['next_run', '<=', new Date()]]);
    }
    async write(args, options){
        args.next_run = this.next_run(args);
        return super.write(args, options);
    }
    async search(domains, opts){
        return this._search(domains, Object.assign({}, opts, {_no_log: true}));
    }
    next_run(model){
        if (model.start_date){
            if (model.repeat <= 0 || moment().isBefore(moment(model.start_date))){
                return model.start_date;
            }
        }
        let interval = cron.parseExpression(model.cron_string);
        return interval.next().toDate();
    }
}

module.exports = ScheduledTask;
