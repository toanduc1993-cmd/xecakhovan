const { BaseCondition } = require('../base');

class ProductCategoryCondition extends BaseCondition {
    async check(ctx, db) {
        const ids = (this.opts.categories || []).map(c => c.id || c).filter(Boolean);
        if (!ids.length) return true;
        if (!ctx.lines || !ctx.lines.length) return false;
        const productIds = [...new Set(ctx.lines.map(l => l.product))];
        if (!productIds.length) return false;
        const Product = db.getModel('product');
        const products = await Product.search([['id', 'IN', productIds]]);
        return products.some(p => ids.includes(p.category_id));
    }
}

module.exports = ProductCategoryCondition;
