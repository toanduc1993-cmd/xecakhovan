const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;

/**
 * Breakdown giá THÀNH PHẦN của một bậc combo. price mirror product_combo.price
 * (giá 1 ĐVT thành phần) để khi tách combo xuất kho, reconciliation
 * "Σ giá thành phần × SL == giá combo" vẫn khớp theo đúng công thức hiện hữu.
 */
class SalePriceTierItem extends Model {
    constructor(db) {
        super("sale_price_tier_item", {
            id: { pk: true, datatype: 'serial', label: 'ID' },
            sale_price_tier: { datatype: DATATYPES.INTEGER, required, label: 'Bậc giá', relationship: { model: 'sale.price.tier', ondelete: 'CASCADE' } },
            item: { datatype: DATATYPES.INTEGER, required, label: 'Sản phẩm thành phần', relationship: { model: 'product', ondelete: 'CASCADE' } },
            price: { datatype: DATATYPES.DECIMAL, required, label: 'Giá 1 ĐVT thành phần' },
        }, db);
        this._unique = ['sale_price_tier', 'item'];
    }

    permissions() {
        return {
            read: auth.VIEW_ORDER.id,
            write: auth.PRICE.id,
            delete: auth.MANAGE.id,
        };
    }
}

module.exports = SalePriceTierItem;
