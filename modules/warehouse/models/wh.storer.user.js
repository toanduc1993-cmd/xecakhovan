const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class WhStorerUser extends Model {
    constructor(db){
        super("wh_storer_user", {
            id: {pk: true, datatype: "serial", label: 'ID'},
            storer: {datatype: DATATYPES.INTEGER, relationship: {model: 'wh.storer', ondelete: "CASCADE"}, required: true, label: 'Chủ hàng'},
            party: {datatype: DATATYPES.INTEGER, relationship: {model: 'res.party', ondelete: "CASCADE"}, required: true, label: 'User'},
        }, db);
        this.name = 'wh.storer.user';
        //Bảng chỉ là map (storer, party) — trùng lặp là dữ liệu sai, không phải trường hợp
        //nghiệp vụ. _unique chỉ được áp lúc CREATE TABLE nên bảng cũ vẫn có thể trùng;
        //xem migration thêm UNIQUE INDEX và guard trong write().
        this._unique = ['storer', 'party'];
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            mine: true,
            write: auth.MANAGE.id
        }
    }
    
    /**
     * Chặn gán trùng (storer, party) tại NGUỒN.
     * Dòng trùng làm mọi truy vấn join sang bảng này nhân đôi kết quả — nặng nhất là
     * pu.order.findById ném "Cannot find pu.order with id N" khi lưu đơn mua.
     */
    async write(args, options){
        if (args && args.storer && args.party){
            let existed = await this.first([['storer', '=', args.storer], ['party', '=', args.party]]);
            if (existed && existed.id != args.id){
                throw new Error('Chủ hàng này đã được gán cho người dùng');
            }
        }
        return super.write(args, options);
    }
    async mine(){
        if (this._user_can(auth.ALL_STORER)){
            const Storer = this.db.getModel('wh.storer');
            let storers = await Storer.search([]);
            return storers.map(s => {
                return {
                    id: s.id, name: s.name, code: s.code
                }
            });
        }
        let storers = await this.search([['party', '=', this.user.party_id]], {
            includes: ['storer'],
            fields: ['storer.id', 'storer.name', 'storer.code']
        })
        return storers.map(w => {
            return {
                id: w.storer_id,
                name: w.storer_name,
                code: w.storer_code
            }
        });
    }
    async has_access(id){
        if (!this.user){
            return false;
        }
        if (this._user_can(auth.ALL_STORER)){
            return true;
        }
        let storers = await this.search([['party', '=', this.user.party_id], ['storer', '=', id]]);
        return storers.length > 0;
    }
}

module.exports = WhStorerUser;