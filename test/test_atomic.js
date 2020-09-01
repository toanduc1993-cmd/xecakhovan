const moment = require('moment'), numeral = require('numeral');
const model = require('template-core/db/models/res.sequence');
const Redis = require("ioredis");
const db = {
    redis: new Redis(),
    app: {}
}

let seq = new model(db);

seq.generate({
    format: "DH.{store}.{date:YYMMDD}.{sequence:0000}",
    key: "DH.{store}.{date:YYMMDD}",
    start: 1,
    step: 1,
    lifetime: 2
}, {
    store: "103223"
}).then(console.log);

