const {Model, DATATYPES} = require('template-core').models;
const {moneyToText} = require('template-core').utils;
const moment = require('moment');
const auth = require('../auth');

class WhInventoryLineOut extends Model {
    constructor(db){
        super('wh_inventory_buyer', {
            id: {pk: true, datatype: DATATYPES.INTEGER, relationship: {model: 'wh.inventory', ondelete: 'CASCADE'}, label: 'ID'},
            customer: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'wh.customer'}, label: 'Khách'},
            shipto: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'res.address'}, label: 'Ship đến'},
            address: {datatype: DATATYPES.STRING_LONG, label: 'Địa chỉ'}, //fallback for not having an address
            phone: {datatype: DATATYPES.SHORT_STRING, required: true, label: 'Số điện thoại'},
            name: {datatype: DATATYPES.STRING_LONG, label: 'Tên'},
            email: {datatype: DATATYPES.STRING, label: 'Email'},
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