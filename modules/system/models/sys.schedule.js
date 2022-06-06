const {Model, DATATYPES} = require('template-core').models;
const moment = require('moment');
const auth = require('../auth');

class ScheduledTask extends Model {
    constructor(db){
        super("sys_schedule", {
            id: {pk: true, datatype: "serial"},
            task: {datatype: DATATYPES.STRING_LONG, required: true},
            name: {datatype: DATATYPES.SHORT_STRING, required: true},
            repeat: {datatype: DATATYPES.INTEGER, required: true},
            interval: {datatype: DATATYPES.SHORT_STRING, required: true},
            start_date: {datatype: DATATYPES.TIMESTAMPTZ, required: true},
            last_run: {datatype: DATATYPES.TIMESTAMPTZ},
            next_run: {datatype: DATATYPES.TIMESTAMPTZ},
            status: {datatype: DATATYPES.INTEGER, required: true},
            days: {datatype: DATATYPES.SHORT_STRING}
        }, db)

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
        if (args.repeat && (args.start_date || args.last_run) && args.interval){
            let orginal_lastrun = args.last_run;
            args.next_run = this.next_run(args);
            args.last_run = orginal_lastrun;
        }
        return super.write(args, options);
    }
    async search(domains, opts){
        return this._search(domains, Object.assign({}, opts, {_no_log: true}));
    }
    next_run(model){
        if (model.repeat <= 0){
            return model.start_date;
        }
        let _next_run;
        if (!model.last_run){
            _next_run = moment(model.start_date);
        }else{
            _next_run = moment(model.last_run);
            let days = model.days.split(",").filter(d => d != "");
            switch(model.interval){
                case this.intervals.WEEKS.id:
                    let last_dow = _next_run.day();
                    let next_dow;
                    for(let d of days){
                        if (d > last_dow){
                            next_dow = d;
                            break;
                        }
                    }
                    if (next_dow){
                        _next_run.day(next_dow);
                    }else{
                        //if days[0] not exist?
                        _next_run.add(model.repeat, model.interval).day(days[0]);
                    }
                    break;
                case this.intervals.MONTHS.id:
                    let last_dom = _next_run.date();
                    let next_dom;
                    for(let d of days){
                        if (d > last_dom){
                            next_dom = d;
                            break;
                        }
                    }
                    if (!next_dom){
                        _next_run.add(model.repeat, model.interval);
                        next_dom = days[0];
                    }
                    let endOfMonth = moment(_next_run).endOf("month").date();
                    if (next_dom > 31){
                        next_dom = endOfMonth;
                        if (next_dom == _next_run.date()){
                            _next_run.add(model.repeat, model.interval);
                            next_dom = days[0];
                            endOfMonth = moment(_next_run).endOf("month").date();
                            if (next_dom > endOfMonth){
                                next_dom = endOfMonth;
                            }
                        }
                    }else if (next_dom > endOfMonth){
                        _next_run.add(model.repeat, model.interval);
                        next_dom = days[0];
                    }
                    _next_run.date(next_dom);
                    break;
                default:
                    _next_run = moment(model.last_run).add(model.repeat, model.interval);
            }
        }
        if (_next_run < moment()){
            model.last_run = moment();
            return this.next_run(model);
        }
        return _next_run.toDate();
    }
}

module.exports = ScheduledTask;