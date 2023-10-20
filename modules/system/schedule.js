const core = require('template-core');
const fs = require('fs');
const {require_auto} = require('template-core');
var ctrl = {};
const _actions = require('./auth');
ctrl.list = async function (req, res, next) {
    try {
        req.required(_actions.MANAGE_SCHEDULE_TASKS);
        let model = req.db.getModel("sys.schedule");
        let statuses = Object.values(model.status);
        let status = {}
        for (let s of statuses) {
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
        const Enum = req.db.getModel("res.enum");
        let categories = await Enum.search([['category', '=', Enum.categories.SEQUENCE]]);
        res.render('system:sequence', {
            categories
        });
    } catch (e) {
        next(e)
    }
}

const path = require('path');
const moment = require('moment');
function parseArgsStringToArgv(value) {
    // ([^\s'"]([^\s'"]*(['"])([^\3]*?)\3)+[^\s'"]*) Matches nested quotes until the first space outside of quotes
    // [^\s'"]+ or Match if not a space ' or "
    // (['"])([^\5]*?)\5 or Match "quoted text" without quotes
    // `\3` and `\5` are a backreference to the quote style (' or ") captured
    const myRegexp = /([^\s'"]([^\s'"]*(['"])([^\3]*?)\3)+[^\s'"]*)|[^\s'"]+|(['"])([^\5]*?)\5/gi;
    const myString = value;
    const myArray = [];
    let match = null;
    do {
        // Each call to exec returns the next regex match as an array
        match = myRegexp.exec(myString);
        if (match !== null) {
            // Index 1 in the array is the captured group if it exists
            // Index 0 is the matched text, which we use if no captured group exists
            let str = firstString(match[1], match[6], match[0]);
            if (str){
                myArray.push(str);
            }
        }
    } while (match !== null);

    return myArray;
}

// Accepts any number of arguments, and returns the first one that is a string
// (even an empty string)
function firstString(...args) {
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (typeof arg === "string") {
            return arg;
        }
    }
}

ctrl.run = function (app) {
    ctrl.db = app.db;
    async function tick() {
        const Schedule = ctrl.db.getModel('sys.schedule');
        let tasks = await Schedule.due_tasks();
        let _client = await app.db.pool.connect();
        for (let task of tasks) {
            try {
                await _client.query("BEGIN");
                if (moment().isAfter(moment(task.next_run))){
                    if (task.task){
                        let idx = task.task.indexOf(' ');
                        let script = task.task.substring(0, idx)
                        let args = task.task.substring(idx+1);
                        if (idx < 0){
                            script = task.task;
                            args = "";
                        }
                        let script_path = path.join(app.app_dir, 'modules', script);
                        if (script && fs.existsSync(script_path)){
                            task = await Schedule.findById(task.id, {_client, lock_update: true});
                            if (moment().isAfter(moment(task.next_run))){
                                const t = require_auto(script_path);
                                await t.execute({ db: ctrl.db, args });
                                await Schedule._write({
                                    id: task.id,
                                    next_run: Schedule.next_run(task),
                                    last_run: new Date(),
                                    status: task.repeat ? Schedule.status.READY.id : Schedule.status.COMPLETED.id
                                }, {_client})
                            }
                        }
                    }
                }
                await _client.query("COMMIT");
            } catch (e) {
                _client.query("ROLLBACK");
            }
        }
        _client.release();
        setTimeout(tick, 60 * 1000);
    }
    setTimeout(tick, 6 * 1000);
}

module.exports = ctrl;
