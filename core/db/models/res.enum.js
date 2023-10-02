const {Model, DATATYPES} = require('./base');

class ResourceEnum extends Model {
    constructor(db){
        super("res_enum", {
            id: {pk: true, datatype: DATATYPES.SHORT_STRING},
            module: {datatype: "VARCHAR(100)", required: true},
            category: {datatype: DATATYPES.SHORT_STRING, required: true},
            name: {datatype: "VARCHAR(250)", required: true},
            evalue: {datatype: "VARCHAR(250)", required: true},
            description: {datatype: "VARCHAR(250)"},
        }, db)

        this.categories = {
            PRINTABLE: "printable",
            SEQUENCE: "sequence",
        }
    }

    permissions(){
        return {
            read: true,
            write: 'unknown',
            printable: true,
        }
    }

    async printable(){
        let list = await this.search([['category', '=', this.categories.PRINTABLE]]);
        return list.map(item => {
            return {
                id: item.evalue,
                text: `[${item.module}] ${item.name}`
            }
        })
    }
}

module.exports = ResourceEnum;