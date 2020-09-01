///Precondition: o and n must have the same attributes
function changes(o, n){
    let changes = {};
    for (var k in o) {
        if (o.hasOwnProperty(k)) {
            if (Array.isArray(o[k])){
                for(let i=0; i<o[k].length; i++){
                    if (o[k][i] != n[k][i]){
                        changes[k] = n[k];
                        break;            
                    }
                }
            }else {
                if (n[k] != o[k]){
                    changes[k] = n[k];
                }
            }
        }
    }
    return changes;
}

function isOperand(el){
    return Array.isArray(el);
}
function isInDomains(values, domains){
    //insert operator if need
    if (!domains || domains.length == 0) { return true }
    let operatorCount = domains.filter(e => e === '&' || e === '|').length;
    let operandCount = domains.length - operatorCount;
    if (operatorCount < operandCount - 1){
        for(let i=0; i<operandCount - operatorCount - 1; i++){
            domains.unshift('&')
        }
    }
    let stack = [];
    const validOperators = ['>', '<', '=', '>=', '<=', '<>'];

    for(let i=domains.length-1; i >= 0; i--){
        if (isOperand(domains[i])){
            let domain = domains[i];
            if (domain.length >= 3 && validOperators.includes(domain[1].toUpperCase())){
                if (!values.hasOwnProperty(domain[0])){
                    stack.push(false);
                }else{
                    let val = values[domain[0]];
                    switch(domain[1].toUpperCase()){
                        case '>': stack.push(val > domain[2]); break;
                        case '<': stack.push(val < domain[2]); break;
                        case '=': stack.push(val == domain[2]); break;
                        case '>=': stack.push(val >= domain[2]); break;
                        case '<=': stack.push(val <= domain[2]); break;
                        case '<>': stack.push(val != domain[2]); break;
                        default:
                            stack.push(false);
                            break;
                    }
                }
            }
        }else{
            let operand1 = stack.pop();
            let operand2 = stack.pop();
            switch(domains[i]){
                case '&':
                    stack.push(operand1 && operand2); break;
                case '|':
                    stack.push(operand1 || operand2); break;
            }
        }
    }
    return stack.pop();
}

module.exports = {
    changes,
    isInDomains
}