const { Model, DATATYPES } = require('template-core').models;

class SysNotification extends Model {
    constructor(db) {
        super("sys_notification", {
            id: { pk: true, datatype: "serial" },
            message: {datatype: DATATYPES.STRING_LONG, required: true, label: 'Nội dung'},
            receiver: {datatype: DATATYPES.INTEGER, required: true, relationship: {model: 'user', ondelete: 'CASCADE'}, label: 'User'},
            is_read: {datatype: DATATYPES.BOOLEAN, required: true, default: false, label: 'Đã đọc'},
            target_url: {datatype: DATATYPES.STRING_LONG, label: 'URL'},
            meta: {datatype: DATATYPES.JSON, label: 'Meta'},
        }, db)
    }

    permissions() {
        return {
            mine: true,
            mark_read: true
        }
    }

    async mine(){
        let new_count = await this.count([['receiver', '=', this.user.id], ['is_read', '=', false]]);
        let notifications = await this.search([['receiver', '=', this.user.id]], {limit: 20});
        return {
            new_count,
            notifications
        }
    }
    async mark_read(id){
        let sql = `UPDATE ${this.tableName} SET is_read=true WHERE id=$1 AND receiver=$2`;
        if (id == 0){
            sql = `UPDATE ${this.tableName} SET is_read=true WHERE is_read=false AND id>$1 AND receiver=$2`;
        }
        await this.pool.query({
            text: sql,
            values: [id, this.user.id]
        })
        return true;
    }

    async write(args, opts){
        return this._write(args, opts, {no_db_log: true});
    }
}

module.exports = SysNotification;