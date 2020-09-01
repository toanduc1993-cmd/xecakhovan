function isOperand(el){
    return Array.isArray(el);
}

function evalPrefix(domains, values){
    //insert operator if need
    if (!domains || domains.length == 0) return {
        text: "1=1",
        values:[]
    };
    let operatorCount = domains.filter(e => e === '&' || e === '|').length;
    let operandCount = domains.length - operatorCount;
    if (operatorCount < operandCount - 1){
        for(let i=0; i<operandCount - operatorCount - 1; i++){
            domains.unshift('&')
        }
    }
    let stack = [];
    const validOperators = ['>', '<', '=', '>=', '<=', '<>', 'IN', 'LIKE', 'ILIKE', 'STARTS', 'ENDS'];
    values = values || [];
    for(let i=domains.length-1; i >= 0; i--){
        if (isOperand(domains[i])){
            let domain = domains[i];
            if (domain.length >= 3 && validOperators.includes(domain[1].toUpperCase())){
                switch(domain[1].toUpperCase()){
                    case 'LIKE':
                    case 'ILIKE':
                        values.push(`%${domain[2]}%`);
                        stack.push(`${domain[0]} ${domain[1]} $${values.length}`);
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
                    default:
                        if (domain[2] === "NULL"){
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
            }
        }else{
            let operand1 = stack.pop();
            let operand2 = stack.pop();
            switch(domains[i]){
                case '&':
                    stack.push(`(${operand1} AND ${operand2})`); break;
                case '|':
                    stack.push(`(${operand1} OR ${operand2})`); break;
            }
        }
    }
    return {
        text: stack.pop(),
        values
    }
}

module.exports = {
    evalPrefix
}