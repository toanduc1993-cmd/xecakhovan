const {Model, DATATYPES} = require('template-core').models;
const {moneyToText} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');

class WhInventoryLineOut extends Model {
    constructor(db){
        super('wh_inventory_carrier', {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'wh.inventory', ondelete: 'CASCADE'}, label: 'ID'},
            driver: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.party'}, label: 'Lái xe'},
            driver2: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.party'}, label: 'Phụ xe'},
            vehicle_licplate: {datatype: DATATYPES.SHORT_STRING, label: 'Biển số xe'},
        }, db);
    }
    async write(args, opts){
        return this._write(args, opts);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
        }
    }
}

module.exports = WhInventoryLineOut;