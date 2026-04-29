function isOperand(el){
    return Array.isArray(el);
}

// Whitelist (table, column) cho operator IN_SUBQUERY.
// Model code phải gọi registerSubqueryTarget() ở module load để cho phép subquery
// xuống bảng/cột tương ứng. Ngăn client gửi domain ['x', 'IN_SUBQUERY', {...}] tự ý
// chọn bảng đọc → giới hạn surface area dù SQL injection đã được chặn ở isValidIdentifier.
const IN_SUBQUERY_WHITELIST = new Set();
function registerSubqueryTarget(table, column){
    if (!isValidIdentifier(table) || !isValidIdentifier(column)){
        throw new Error(`registerSubqueryTarget: invalid identifier ${table}.${column}`);
    }
    IN_SUBQUERY_WHITELIST.add(`${table}.${column}`);
}
function isSubqueryTargetAllowed(table, column){
    return IN_SUBQUERY_WHITELIST.has(`${table}.${column}`);
}

function isValidIdentifier(str){
    return !!str && /^[a-zA-Z_@#][a-zA-Z_@#0-9]{0,127}(\.[a-zA-Z_@#][a-zA-Z_@#0-9]{0,127})?$/.test(str);
}

function evalPrefix(domains, values){
    //insert operator if need
    if (!domains || domains.length == 0) return {
        text: "1=1",
        values: values || []
    };
    // let operatorCount = domains.filter(e => e === '&' || e === '|').length;
    // let operandCount = domains.filter(e => e != '!').length - operatorCount;
    // if (operatorCount < operandCount - 1){
    //     for(let i=0; i<operandCount - operatorCount - 1; i++){
    //         domains.unshift('&')
    //     }
    // }
    let stack = [];
    const validOperators = ['>', '<', '=', '>=', '<=', '<>', 'IN', 'LIKE', 'ILIKE', 'STARTS', 'ENDS', 'TSPLAIN', 'IEQ',
        '&&',
        'FLAT_ARRAY_CONTAINS',
        'IN_SUBQUERY',
    ];
    values = values || [];
    let named = {};
    for(let i=domains.length-1; i >= 0; i--){
        if (isOperand(domains[i])){
            let domain = domains[i];
            if (domain.length >= 3 && validOperators.includes(domain[1].toUpperCase())){
                //domain[0] must be a valid column. protect against sql injection.
                if (!domain[0] || typeof domain[0] !== 'string'){
                    continue;
                }
                
                if (!isValidIdentifier(domain[0])){
                    continue;
                }

                if (domain[1].toUpperCase() !== 'IN_SUBQUERY' &&
                    typeof domain[2] == 'object' &&
                    !!domain[2] &&
                    typeof domain[2].column == 'string' &&
                    isValidIdentifier(domain[2].column)){
                    //comparing two fields
                    //khong can escape vi da co regex test o tren roi.
                    let right = domain[2].column;
                    switch(domain[1].toUpperCase()){
                        case 'IEQ': 
                            stack.push(`LOWER(${domain[0]}) = LOWER(${right})`);
                        break;
                        case 'STARTS':
                        case 'ENDS':
                        case 'IN':
                        case 'FLAT_ARRAY_CONTAINS':
                        case 'TSPLAIN':
                            break;
                        default:
                            stack.push(`${domain[0]} ${domain[1]} ${right}`);
                            break;
                    }
                }else{
                    switch(domain[1].toUpperCase()){
                        case 'LIKE':
                        case 'ILIKE':
                            values.push(`%${domain[2]}%`);
                            stack.push(`${domain[0]} ${domain[1]} $${values.length}`);
                        break;
                        //so sanh khong phan biet hoa thuong
                        case 'IEQ': 
                            values.push(`${domain[2]}`);
                            stack.push(`LOWER(${domain[0]}) = LOWER($${values.length})`);
                        break;
                        case 'STARTS':
                            values.push(`${domain[2]}%`);    
                            stack.push(`${domain[0]} ILIKE $${values.length}`);
                            break;
                        case 'ENDS':
                            values.push(`%${domain[2]}`);
                            stack.push(`${domain[0]} ILIKE $${values.length}`);
                            break;
                        case 'IN':
                            values.push(domain[2]);
                            stack.push(`${domain[0]} = ANY($${values.length})`);
                            break;
                        case 'FLAT_ARRAY_CONTAINS':
                            values.push(domain[2]);
                            stack.push(`$${values.length} = ANY(STRING_TO_ARRAY(${domain[0]}, ';'))`);
                            break;
                        case 'TSPLAIN':
                            values.push(domain[2]);
                            stack.push(`${domain[0]} @@ plainto_tsquery('simple', $${values.length})`);
                            break;
                        case 'IN_SUBQUERY': {
                            // value: { table, column, filter? }
                            // filter là domain array — eval an toàn qua evalPrefix, dùng chung values
                            // → placeholder số liên tục, không bị SQL injection.
                            // (table, column) phải nằm trong whitelist do model code đăng ký
                            // qua registerSubqueryTarget() — chặn client tự chọn bảng đọc.
                            const subq = domain[2];
                            if (!subq || typeof subq !== 'object') break;
                            if (!isValidIdentifier(subq.table) || !isValidIdentifier(subq.column)) break;
                            if (!isSubqueryTargetAllowed(subq.table, subq.column)) break;
                            const sub = evalPrefix(subq.filter || [], values);
                            stack.push(`${domain[0]} IN (SELECT ${escapeIdentifier(subq.column)} FROM ${escapeIdentifier(subq.table)} WHERE ${sub.text})`);
                            break;
                        }
                        default:
                            if (domain[2] === "NULL" || domain[2] === null){
                                if (domain[1] == '<>'){
                                    stack.push(`${domain[0]} IS NOT NULL`);    
                                }else{
                                    stack.push(`${domain[0]} IS NULL`);
                                }
                            }else{
                                values.push(domain[2]);
                                stack.push(`${domain[0]} ${domain[1]} $${values.length}`);
                            }
                            break;
                    }
                    if (domain[3]){
                        named[domain[3]] = values.length;
                    }
                }
            }
        }else{
            //TODO: may there be a way to reduce parentheses
            // the current implementation will produce (((a AND b) AND c) AND d) while 
            // (a AND b AND c AND d) is more elegant
            let operand1 = stack.pop();
            let operand2;
            switch(domains[i]){
                case '!':
                    stack.push(`(NOT ${operand1})`); break;
                case '&':
                    operand2 = stack.pop();
                    stack.push(`(${operand1} AND ${operand2})`); break;
                case '|':
                    operand2 = stack.pop();
                    stack.push(`(${operand1} OR ${operand2})`); break;
            }
        }
    }
    return {
        text: stack.join(' AND '),
        values,
        named
    }
}

/**
 * Copy from pg source code
 * @param {*} str 
 * @returns 
 */
 function escapeIdentifier(str) {
    if (!str){
        return "";
    }
    if (str.indexOf('.')){
        return str.split('.').map(s => '"' + s.replace(/"/g, '""') + '"').join('.')
    }
    return '"' + str.replace(/"/g, '""') + '"'
}

function escapeAs(str){
    if (!str){
        return "";
    }
    return str.replace(/[^a-zA-Z0-9_]/g, "");
}

function isOrderDirection(text){
    if (!text) return false;
    const regex = /^(desc|asc)(\s+nulls\s+(first|last))?$/gi;
    // let _text = text.trim().toUpperCase();
    // return (_text === 'DESC' || _text === 'ASC');
    return regex.test(text);
}

module.exports = {
    evalPrefix,
    escapeIdentifier,
    escapeAs,
    isOrderDirection,
    registerSubqueryTarget,
    isSubqueryTargetAllowed,
}