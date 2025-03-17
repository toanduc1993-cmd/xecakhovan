const {Model, DATATYPES} = require('template-core').models;
const {moneyToText} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');

class WhInventoryLineOut extends Model {
    constructor(db){
        super("wh_inventory_line_out", {
            line_source: {pk: true, datatype: DATATYPES.INTEGER, label: "Nguồn"},
            line: {pk: true, datatype: DATATYPES.INTEGER, label: "Dòng"},
            //số lượng theo đơn vi tính cơ bản
            quantity: {datatype: DATATYPES.FLOAT, required: true, label: 'Số lượng cơ bản'} ,
            batch_id: {pk: true, datatype: DATATYPES.INTEGER, label: "Số lô"},
        }, db);
    }
    async write(args, opts){
        return this._write(args, opts, {no_db_log: true});
    }

    async change_line(from, to, opts){
        let sql = `UPDATE ${this.tableName} SET line = $1 WHERE line = $2 AND line_source = $3`;
        this.log.debug({text: sql, values: [to, from.line, from.line_source]}, "sql change line");
        return opts._client.query({text: sql, values: [to, from.line, from.line_source]});
    }

}

module.exports = WhInventoryLineOut;