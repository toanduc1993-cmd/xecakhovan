const yargs = require('yargs');
async function execute(context){
    //let args = yargs(context.args).argv;
    try {
        const Product = context.db.getModel('utop.product');
        await Product.update_inventory();
    } catch (error) {
        throw error;
    }
}

module.exports = {
    execute
}