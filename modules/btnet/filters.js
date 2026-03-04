async function order_read(order){
    //Có cần bật theo chủ hàng hay không?
}

/**
 * Đối với BTNET, cần lấy sản phẩm theo combo
 * 
 * @param {*} val 
 * @param {*} model 
 * @param {*} order_id 
 * @param {*} owner 
 * @param {*} product_ids 
 * @param {*} opts
 * @returns 
 */
async function product_check_avaiability(val, model, order_id, owner, product_ids, opts={}){
    const order_id_cmp = opts.count_former_pending === true ? "<" : "<>";
    //lấy các sản phẩm trong đơn hàng theo combo.
    const sql = `SELECT 
    c.item as product, SUM(l.qty_base * c.quantity) AS qty_base, ARRAY_AGG(l.id) as ids
    FROM sale_order_line AS l
    LEFT JOIN product_combo c ON l.product = c.product
    LEFT JOIN sale_order AS o ON l.order_id = o.id
    WHERE c.id > 0 AND l.order_id ${order_id_cmp} $1 AND c.item = ANY($2) AND o.status > 1 AND o.status <> 31 AND o.status <= $3
    AND o.owner = $4
    GROUP BY c.item`;
    //TODO: cần xử lý đang dòng đã xuất kho 1 phần

    let pendings = await model.pool.query({
        text: sql,
        values: [order_id, product_ids, model.STATUS.ISSUED_PARTLY, owner]
    });
    for(let i of pendings.rows){
        if (val[i.product]){
            val[i.product].pending += i.qty_base;
        }else{
            val[i.product] = {
                pending: 0,
                instock: i.quantity_base,
                pending_detail: null,
                instock_data: null
            }
        }
    }
    return val;
}

module.exports = {
    product_check_avaiability
}