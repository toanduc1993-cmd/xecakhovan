const core = require('template-core');
const {round} = core.utils;

async function get_materials(obj, id){
    let inv = await obj.findById(id);
    if (inv.type != 15){
        throw new Error('Invalid operation')
    }
    const Line = obj.db.getModel('wh.inventory.line', this.context);
    const BOM = obj.db.getModel('oem.bom');
    const Product = obj.db.getModel('product');

    let lines = await Line.search([['inventory', '=', id]]);
    let out_lines = [];

    let attrition = {};
    for(let line of lines){
        let boms = await BOM.search([['product', '=', line.product]]);
        for(let bom of boms){
            let product = await Product.findById(bom.material);
            let unit = await Product.get_base_unit(product.id);
            if (!bom.finished_qty){
                bom.finished_qty = 1;
            }
            let quantity = round(bom.quantity * line.qty_base / bom.finished_qty, 2);
            out_lines.push({
                product: bom.material,
                quantity,
                issue_code: 0,
                product_code: product.code, 
                product_name: product.name, 
                unit: unit.id, 
                price: product.list_price
            })
            if (!attrition[bom.material]){
                attrition[bom.material] = 0;
            }
            attrition[bom.material] += round(quantity * bom.attrition / 100, 3);   
        }
    }
    for(let product of Object.keys(attrition)){
        let p = out_lines.find(l => l.product == product);
        out_lines.push({
            product: p.product,
            quantity: Math.ceil(attrition[product]),
            issue_code: 2, //xuat bu hao hut
            product_code: p.product_code, 
            product_name: p.product_name, 
            unit: p.unit, 
            price: p.price
        })
    }
    return {
        code: inv.code,
        owner: inv.owner,
        lines: out_lines
    }
}

module.exports = {
    get_materials
}