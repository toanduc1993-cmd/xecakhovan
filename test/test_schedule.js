const moment = require('moment');
const schedule = require('../modules/system/models/sys.schedule');

let model = new schedule({app: {}});

let n = model.next_run({
    interval: 'week',
    days: "0",
    repeat: 1,
    start_date: new Date(2020, 04, 01),
})
console.log(moment(n).format("DD/MM/YYYY HH:mm:ss dddd"));
n = model.next_run({
    interval: 'week',
    days: "0,1,5",
    repeat: 2,
    start_date: new Date(2020, 05, 01),
})
console.log(moment(n).format("DD/MM/YYYY HH:mm:ss dddd"));

n = model.next_run({
    interval: 'month',
    days: "1,18",
    repeat: 1,
    start_date: new Date(2020, 04, 01),
})
console.log(moment(n).format("DD/MM/YYYY HH:mm:ss dddd"));

n = model.next_run({
    interval: 'month',
    days: "30",
    repeat: 1,
    start_date: (new Date(2019, 01, 01)).setHours(13),
})
console.log(moment(n).format("DD/MM/YYYY HH:mm:ss dddd"));
