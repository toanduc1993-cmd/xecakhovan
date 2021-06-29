const { Model, DATATYPES } = require('./base');
const moment = require('moment'), numeral = require('numeral');

class ResourceSequence extends Model {
    constructor(db) {
        super("res_sequence", {
            id: { pk: true, datatype: DATATYPES.SHORT_STRING},
            name: { datatype: "VARCHAR(100)", required: true },
            format: { datatype: "VARCHAR(250)", required: true },
            key: { datatype: "VARCHAR(250)", required: true },
            start: { datatype: DATATYPES.INTEGER, required: true },
            step: { datatype: DATATYPES.INTEGER, required: true },
            lifetime: { datatype: DATATYPES.INTEGER, required: true }
        }, db)
        this.redis = db.redis;
    }

    permissions(){
        return {
            read: true,
            write: "sys_sequence"
        }
    }

    async init() {
        await super.init();
    }
    async sync() {
        await super.sync();
    }

    async gen(id, data){
        let def = await this.findById(id);
        return this.generate(def, data);
    }

    async generate(definition, data) {
        //sequence "DH.{date:YYMMDD}"
        //format "DH.{date:YYMMDD}.{sequence:####}"
        let regex = /\{([^\}]+)\}/gm;

        let code = definition.format;
        let prefix = definition.key;
        let dict = {};

        let matches = definition.key.match(regex);
        if (matches){
            for (let match of matches) {
                if (dict[match]) {
                    prefix = prefix.replace(match, dict[match]);
                } else {
                    let str = match.substr(1, match.length - 2);
                    let value = ""
                    if (data[str]) {
                        value = data[str];
                    } else {
                        let parts = str.split(':');
                        switch (parts[0]) {
                            case 'date':
                                value = moment().format(parts[1] || "YYMM");
                                break;
                            default:
                                value = "";
                                break;
                        }
                    }
                    dict[match] = value;
                    prefix = prefix.replace(match, value);
                }
            }
        }

        matches = definition.format.match(regex);
        for (let match of matches) {
            if (dict[match]) {
                code = code.replace(match, dict[match]);
            } else {
                let str = match.substr(1, match.length - 2);
                let value = ""
                if (data[str]) {
                    value = data[str];
                } else {
                    let parts = str.split(':');
                    switch (parts[0]) {
                        case 'date':
                            value = moment().format(parts[1] || "YYMM");
                            break;
                        case 'sequence':
                            let seq = await this.db.increase(prefix, definition.start, definition.step, definition.lifetime);
                            value = numeral(seq).format(parts[1])
                            break;
                        default:
                            value = "";
                            break;
                    }
                }
                dict[match] = value;
                code = code.replace(match, value);
            }
        }
        return code;
    }
}

module.exports = ResourceSequence;