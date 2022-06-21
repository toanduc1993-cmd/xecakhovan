const pino = require('pino'),
    path = require('path'),
    moment = require('moment');

function Log(opts){
    this.opts = opts;
    instance(this);
}
function instance(obj){
    let config = obj.opts;
    let dest = null;
    if (config.path == 'console'){
        //neu set dest thi se khong chay trong moi truong PM2
        //dest = pino.destination();
    }else {
        let key = ""
        if (config.rotate){
            if (config.rotate == 'month'){
                key = moment().format('YYYY-MM');
            }else{
                key = moment().format('YYYY-MM-DD');
            }
            dest = pino.destination(`${config.path}-${key}.log`);
        }else{
            dest = pino.destination(`${config.path}.log`);
        }
        if (obj._key != key){
            obj._key = key;
            obj._logger = pino({
                name: config.name,
                level: config.level
            }, dest);
            return obj._logger;
        }
    }
    if (!obj._logger){
        obj._logger = pino({
            name: config.name,
            level: config.level
        }, dest);
    }
    return obj._logger;
}
Log.prototype.info = function(...args){
    instance(this);
    this._logger.info(...args);
}
Log.prototype.error = function(...args){
    instance(this);
    this._logger.error(...args);
}
Log.prototype.warn = function(...args){
    instance(this);
    this._logger.warn(...args);
}
Log.prototype.debug = function(...args){
    instance(this);
    this._logger.debug(...args);
}
Log.prototype.trace = function(...args){
    instance(this);
    this._logger.trace(...args);
}
Log.prototype.level = function(level){
    instance(this);
    this._logger.level = level;
}
var log = {};
var loggers = {};
log.init = function(opts){
    log.opts = opts;
}
log.getLogger = function(name){
    if (!loggers[name]){
        log.opts.name = name;
        loggers[name] = new Log(Object.assign({
            level: 'info'
        }, log.opts) );
    }
    return loggers[name];
}

const fs = require('fs');

/**
 * Remove log files older than {days} days
 * @param {number} days 
 */
log.clean = function(days){
    if (log.opts.path === 'console') return;
    let dir = path.dirname(log.opts.path);

    fs.readdir(dir, (err, files) => {
        for(let file of files){
            fs.stat(path.join(dir, file), function(err, stat) {
                var endTime;
                if (err) {
                  return;
                }
                endTime = moment(stat.mtime).add(days, 'days');
                if (endTime.isBefore(moment()) && path.extname(file) == '.log'){
                    fs.unlink(path.join(dir, file), err => {})
                }
            });
        }
    })
}

module.exports = log;