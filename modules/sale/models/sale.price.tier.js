const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

/**
 * Một BẬC giá theo số lượng của 1 dòng bảng giá (sale_price_item).
 * - min_qty: ngưỡng số lượng theo ĐVCB. Áp bậc có min_qty lớn nhất mà min_qty <= qty_base.
 * - price: giá 1 ĐVCB cho SP thường. Với combo, price = Σ(sale_price_tier_item.price × qty_unit)
 *   được tính & ghi bởi SalePriceItem.write_tiers (không nhập trực tiếp).
 * Bậc cơ sở (min_qty = 1) KHÔNG lưu ở đây — dùng sale_price_item.price sẵn có.
 */
class SalePriceTier extends Model {
    constructor(db) {
        super("sale_price_tier", {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            sale_price_item: { datatype: DATATYPES.INTEGER, required, label: 'Dòng bảng giá', relationship: { model: 'sale.price.item', ondelete: 'CASCADE' } },
            min_qty: { datatype: DATATYPES.DECIMAL_3, required, label: 'Số lượng từ (ĐVCB)' },
            //Giá theo ĐƠN VỊ ĐÃ CHỌN (unit); NULL unit ⇒ giá theo ĐVCB.
            price: { datatype: DATATYPES.DECIMAL, label: 'Giá' },
            //Đơn vị người dùng nhập bậc (NULL = ĐVCB). Chỉ dùng cho SP phi combo.
            unit: { datatype: DATATYPES.INTEGER, label: 'Đơn vị tính', relationship: { model: 'res.unit' } },
        }, db);
        this._unique = ['sale_price_item', 'min_qty'];
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.PRICE.id,
            delete: auth.MANAGE.id,
        };
    }
}

module.exports = SalePriceTier;
