const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class CbgPos extends Model {
    constructor(db){
        super("cbg_pos", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            name: {datatype: DATATYPES.TEXT, required, label: "Tên đơn vị"},
            bdt: {datatype: DATATYPES.TEXT, required, label: 'Bưu Điện Tỉnh'},
            province: {datatype: DATATYPES.INTEGER, required, label: "Tỉnh/Thành phố", relationship: {model: 'res.address.entity'}},
        }, db);
    }

    permissions(){
        return {
            write: auth.MANAGE.id,
            read: true,
            provinces: true,
        }
    }

    async provinces(){
        const items = await this.search([], {
            fields: ['province.id', 'province.name', 'province.country'],
            includes: ['province'],
            distinct: true,
            orderBy: ['province.id'],
        });

        return items.map(i => {
            return {
                id: i.province_id,
                name: i.province_name,
                country: i.province_country,
            }
        });
    }
}

module.exports = CbgPos;