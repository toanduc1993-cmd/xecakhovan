let conf = {}
if (process.env.SA_CONFIG){
    conf = require('./' + process.env.SA_CONFIG);
}else{
    conf = require('./dev');
}
module.exports = conf;