var conf = require('./dev');
if (process.env.SA_CONFIG){
    conf = require('./' + process.env.SA_CONFIG);
}
module.exports = conf;