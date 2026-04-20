const { BaseCondition } = require('../base');

class ProductComboCondition extends BaseCondition {
    async check(ctx, db) {
        // opts.mode: 'only_combo' | 'only_non_combo' | 'any_combo' | 'any_non_combo'
        const mode = this.opts.mode || 'any_combo';
        if (!ctx.lines || !ctx.lines.length) return false;
        const productIds = [...new Set(ctx.lines.map(l => l.product))];
        if (!productIds.length) return false;
        const Product = db.getModel('product');
        const products = await Product.search([['id', 'IN', productIds]]);
        const comboFlags = products.map(p => !!p.is_combo);
        switch (mode) {
            case 'only_combo':      return comboFlags.length > 0 && comboFlags.every(Boolean);
            case 'only_non_combo':  return comboFlags.length > 0 && comboFlags.every(f => !f);
            case 'any_combo':       return comboFlags.some(Boolean);
            case 'any_non_combo':   return comboFlags.some(f => !f);
            default:                return true;
        }
    }
}

module.exports = ProductComboCondition;
