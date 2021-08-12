const core = require('template-core');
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
function wait(ms){
    return new Promise((resolve, reject) => {
        setTimeout(function(){
            resolve()
        }, ms);
    })
}
ctrl.run = async function (app) {
    ctrl.db = app.db;
    async function run_task(task){
        if (moment().isBefore(moment(task.next_run))){
            return;
        }
        let args = parseArgsStringToArgv(task.task);
        let script = args.shift();
        if (!script){
            return;
        }
        let _client = await app.db.pool.connect();
        try {
            await _client.query("BEGIN");
            task = await Schedule.findById(task.id, {_client, lock_update: true});
            if (task.status == Schedule.status.READY.id && moment().isAfter(moment(task.next_run))){
                const t = require(path.join(app.app_dir, 'modules', script));
                await t.execute({ db: ctrl.db, args });
                await Schedule.write({
                    id: task.id,
                    next_run: Schedule.next_run(task),
                    last_run: new Date(),
                    status: task.repeat ? Schedule.status.READY.id : Schedule.status.COMPLETED.id
                }, {_client});
            }
            await _client.query("COMMIT");
            _client.emit('committed');
        } catch (e) {
            _client.query("ROLLBACK");
        } finally {
            _client.release();
        }
    }
    async function tick() {
        const Schedule = ctrl.db.getModel('sys.schedule');
        let tasks = await Schedule.due_tasks();
        for (let task of tasks) {
            run_task(task);
        }
    }
    while(true){
        await wait(60 * 1000);
        await tick();
    }
}

module.exports = ctrl;
