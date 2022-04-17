const {Model, DATATYPES} = require('template-core').models;
const {moneyToText} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');

class WhInventoryLineOut extends Model {
    constructor(db){
        super("wh_inventory_line_out", {
            line_source: {pk: true, datatype: DATATYPES.INTEGER},
            line: {pk: true, datatype: DATATYPES.INTEGER},
            quantity: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng'}
        }, db);
    }
    async write(args, opts){
        return this._write(args, opts);
    }
}

module.exports = WhInventoryLineOut;