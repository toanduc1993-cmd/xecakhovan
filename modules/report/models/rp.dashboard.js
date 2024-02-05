const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

class ReportDashboard extends Model {
    constructor(db){
        super("rp_dashboard", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            name: {datatype: DATATYPES.STRING, label: "Tên", required},
            options: {datatype: DATATYPES.JSONB, label: "Options"},
        }, db);
    }

    permissions(){
        return {
            models: true,
            read: auth.VIEW.id,
            write: auth.MANAGE,
        }
    }

    async read(domains, options){
        let items = await this.search(domains, options);
        const VS = this.db.getModel('rp.visual');
        for(let item of items){
            item.visuals = await VS.search(
                [['dashboard', '=', item.id]],
                {
                    orderBy: 'ordering asc'
                }
            )
        }
        return items;
    }
}

module.exports = ReportDashboard;