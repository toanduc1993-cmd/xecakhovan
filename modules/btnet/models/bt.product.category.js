const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;

/**
 * 3 cặp nhóm của Báo cáo đối soát KPI BTNet, mỗi cặp phải loại trừ nhau để tổng tiền thu
 * của 3 cặp bằng nhau:
 *   - Combo / Bậc thang        : Combo suy từ product_combo, thắng Bậc thang khi trùng.
 *   - G20 (is_oem) / Phân phối (is_other) : loại trừ được ĐẢM BẢO TẠI KHÂU CẤU HÌNH (xem
 *     _assert_group_exclusive) thay vì áp ưu tiên khi tính báo cáo — sai cấu hình phải lộ ra
 *     để nghiệp vụ sửa, không được che bằng ưu tiên ngầm.
 *   - is_kpi tri-state         : NULL = chưa phân loại / true = tính KPI / false = không tính KPI.
 */
class BtnetProductCategory extends Model {
    constructor(db){
        super("bt_product_category", {
            id: {pk: true, datatype: DATATYPES.INTEGER, label: "Product Id", relationship: {model: 'product'}},
            category: {datatype: DATATYPES.INTEGER, label: "Danh mục", required: true, relationship: {model: 'bt.category'}},
            is_oem: {datatype: DATATYPES.BOOLEAN, default: false, label: "Là OEM"},
            is_other: {datatype: DATATYPES.BOOLEAN, default: false, label: "Là Khác"},
            is_bac_thang: {datatype: DATATYPES.BOOLEAN, default: false, label: "Là Bậc thang"},
            //Tri-state, KHÔNG default false: NULL = chưa phân loại (xem migration is_kpi).
            is_kpi: {datatype: DATATYPES.BOOLEAN, label: "Tính KPI"},
        }, db);
    }

    permissions(){
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        }
    }

    /**
     * G20 và Hàng Phân phối là 2 nhóm của CÙNG một cặp → 1 sản phẩm không thể thuộc cả hai.
     * Chặn ngay khi lưu cấu hình để báo cáo không phải đoán ưu tiên.
     * Update một phần (chỉ gửi 1 cờ) được merge với bản ghi hiện tại trước khi kiểm tra.
     */
    async _assert_group_exclusive(data, options){
        let is_oem = data.is_oem;
        let is_other = data.is_other;
        if ((is_oem === undefined || is_other === undefined) && data.id){
            const current = await this.first([['id', '=', data.id]], options);
            if (current){
                if (is_oem === undefined) is_oem = current.is_oem;
                if (is_other === undefined) is_other = current.is_other;
            }
        }
        if (is_oem === true && is_other === true){
            throw new Error('Một sản phẩm không thể vừa là G20 vừa là Hàng Phân phối — hai nhóm này thuộc cùng một cặp đối soát. Hãy bỏ chọn một trong hai.');
        }
    }

    async _write(data, options, extra){
        await this._assert_group_exclusive(data, options);
        return super._write(data, options, extra);
    }

    async _import(data, orgs){
        if (data.product_code){
            const Product = this.db.getModel('product');
            const product = await Product.first([['code', '=', data.product_code.toString().trim()]]);
            if (product){
                data.id = product.id;
            }else{
                throw new Error("Product not found");
            }
        }
        if (data.category1){
            const Category = this.db.getModel('bt.category');
            const cat = await Category.first([
                ['key', '=', Category.makekey([data.category1, data.category2, data.category3])]
            ]);
            if (cat){
                data.category = cat.id;
            }else{
                let c = await Category.write({
                    level1: data.category1.trim(),
                    level2: data.category2 ? data.category2.trim() : '',
                    level3: data.category3 ? data.category3.trim() : '',
                });
                data.category = c.id;
            }
        }
        return this._write(data, orgs);
    }
}

module.exports = BtnetProductCategory;