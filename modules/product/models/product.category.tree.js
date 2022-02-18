const {Model, DATATYPES} = require('template-core').models;
const auth = require('../auth');

class ProductCategoryTree extends Model {
    constructor(db){
        super("product_category_tree", {
            id: {pk: true, datatype: "serial"},
            category_id: {datatype: "integer", relationship: {model: 'product.category', ondelete: 'CASCADE'}, label: "Danh mục"},
            ancestor_id: {datatype: "integer", relationship: {model: 'product.category', ondelete: 'CASCADE'}, label: "Danh mục cha"},
            distance: {datatype: DATATYPES.INTEGER, label: "Khoảng cách"}
        }, db)
    }

    permissions(){
        return {
        }
    }

    async new_category(category, parent){
        if (!parent || parent <= 0){
            return;
        }
        let _client = await this.pool.connect();
        try{
            await _client.query("BEGIN");
            await this.write({category_id: category, ancestor_id: parent, distance: 1}, {_client});
            let sql = `INSERT INTO ${this.tableName} (category_id, ancestor_id, distance)
            SELECT $1 category_id, source.ancestor_id, source.distance + 1 as distance FROM ${this.tableName} source WHERE source.category_id=$2`;
            await _client.query({
                text: sql,
                values: [category, parent]
            })
            await _client.query("COMMIT");
            _client.emit('committed');
        }catch(e){
            await _client.query("ROLLBACK");
            throw e;
        }finally{
            _client.release();
        }
    }
    async parent_change(category, parent){
        let current = await this.first([['category_id', '=', category], ['distance', '=', 1]]);
        if (!current || current.ancestor_id == parent){
            return;
        }
        if (!parent){
            return;
        }
        if (current){
            let _client = await this.pool.connect();
            //delete current.
            let sql = `DELETE ${this.tableName} t1
                       USING ${this.tableName} t2
                       WHERE t1.category_id = t2.category_id AND t2.distance > t1.distance AND t1.ancestor_id=$1`
            try{
                
                await _client.query("BEGIN");
                await _client.query({
                    text: sql,
                    values: [category]
                })
                await this.remove([['id', '=', current.id]], {_client});
                await _client.query("COMMIT");
                _client.emit('committed');
            }catch(e){
                await _client.query("ROLLBACK");
                throw e;
            }finally{
                _client.release();
            }
        }
        return this.new_category(category, parent);
    }

    async update_all(){
        const Category = this.db.getModel('product.category');
        let categories = await Category.search([]);
        let table = [];
        function build(id){
            let children = categories.filter(c => c.parent_id == id);
            for(let child of children){
                table.push({category_id: child.id, ancestor_id: id, distance: 1});
                let ancestors = table.filter(t => t.category_id == id);
                for(let a of ancestors){
                    table.push({category_id: child.id, ancestor_id: a.ancestor_id, distance: a.distance + 1})
                }
                build(child.id);
            }
        }
        let root = categories.filter(c => !c.parent_id);
        for(let c of root){
            build(c.id);
        }
        //
        let current = await this.search([]);
        //remove item.
        for(let row of current){
            let exist = table.find(t => t.category_id == row.category_id && t.ancestor_id == row.category_id);
            if (!exist){
                await this.remove([['id', '=', exist.id]]);
            }else if (exist.distance != row.distance){
                row.distance = exist.distance;
                await this.write(row)
            }
        }
        //add new
        for(let row of table){
            let exist = current.find(t => t.category_id == row.category_id && t.ancestor_id == row.ancestor_id);
            if (!exist){
                await this.write(row);
            }
        }
    }
}

module.exports = ProductCategoryTree;