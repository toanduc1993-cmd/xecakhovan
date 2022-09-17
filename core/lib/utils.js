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
var ChuSo = new Array(" không ", " một ", " hai ", " ba ", " bốn ", " năm ", " sáu ", " bảy ", " tám ", " chín ");
var Tien = new Array("", "nghìn", "triệu", "tỷ", "nghìn tỷ", "triệu tỷ");

//1. Hàm đọc số có ba chữ số;
function append(...args){
    let r = args.filter(a => !!a).map(a => a.trim()).join(" ");
    return r;
}
function DocSo3ChuSo(baso, follow) {
    var tram;
    var chuc;
    var donvi;
    var KetQua = "";
    tram = parseInt(baso / 100);
    chuc = parseInt((baso % 100) / 10);
    donvi = baso % 10;
    if (tram == 0 && chuc == 0 && donvi == 0) return "";
    if (tram != 0 || follow) {
        KetQua = append(KetQua, ChuSo[tram], "trăm");
        if ((chuc == 0) && (donvi != 0)) KetQua = append(KetQua, "linh")
    }
    if ((chuc != 0) && (chuc != 1)) {
        KetQua = append(KetQua, ChuSo[chuc], "mươi");
        if ((chuc == 0) && (donvi != 0)) KetQua = append(KetQua, "linh")
    }
    if (chuc == 1) KetQua = append(KetQua,"mười ");
    switch (donvi) {
        case 1:
            if ((chuc != 0) && (chuc != 1)) {
                KetQua = append(KetQua, "mốt ");
            }
            else {
                KetQua = append(KetQua,ChuSo[donvi]);
            }
            break;
        case 5:
            if (chuc == 0) {
                KetQua = append(KetQua,ChuSo[donvi]);
            }
            else {
                KetQua = append(KetQua, "lăm ");
            }
            break;
        default:
            if (donvi != 0) {
                KetQua = append(KetQua,ChuSo[donvi]);
            }
            break;
    }
    return KetQua;
}

//2. Hàm đọc số thành chữ (Sử dụng hàm đọc số có ba chữ số)

function DocTienBangChu(SoTien) {
    var lan = 0;
    var i = 0;
    var KetQua = "";
    var tmp = "";
    var ViTri = [0,0,0,0,0,0]
    if (SoTien < 0) return "Số tiền âm !";
    if (SoTien == 0) return "Không đồng !";
    if (SoTien > 8999999999999999) {
        return "Số quá lớn!";
    }
    let so = Math.floor(SoTien);
    let str_dec = "";
    if (so < SoTien){
        //doc phan thap phan
        let dec = SoTien.toString().split(".")[1]
        let n = parseInt(dec);
        if (n > 9 && n < 100){
            str_dec = DocSo3ChuSo(n);
        }else{
            for(let d of dec){
                str_dec = append(str_dec, ChuSo[parseInt(d)]);
            }
        }
    }

    for(let i=0; i<ViTri.length; i++){
        if (so <= 0) break;
        let part = so % 1000;
        ViTri[i] = part;
        lan=i
        so = (so - part) / 1000;
    }

    for (i = lan; i >= 0; i--) {
        tmp = DocSo3ChuSo(ViTri[i], i<lan);
        KetQua = append(KetQua, tmp);
        if (ViTri[i] > 0) KetQua = append(KetQua, Tien[i]);
        //if ((i > 0) && (tmp.length > 0)) KetQua += ',';//&& (!string.IsNullOrEmpty(tmp))
    }
    //    if (KetQua.substring(KetQua.length - 1) == ',')
    //    {
    //         KetQua = KetQua.substring(0, KetQua.length - 1);
    //    }
    KetQua = KetQua.substring(0, 1).toUpperCase() + KetQua.substring(1);
    if (str_dec){
        KetQua = append(KetQua, "phảy", str_dec, "đồng.");
    }else{
        KetQua = append(KetQua, "đồng.");
    }
    return KetQua;
}

function round(value, decimals) {
    return Number(Math.round(value+'e'+decimals)+'e-'+decimals);
}

/**
 * Tìm các dòng cần xóa và xóa các id nếu cần để tránh dòng bị đổi từ đối tượng này sang đối tượng khác.
 * @param {*} lines 
 * @param {*} current_lines 
 * @returns 
 */
function prepare_lines(lines, current_lines){
    let to_remove = [];
    for(let line of current_lines){
        if (!lines.find(l => l.id == line.id)){
            to_remove.push(line.id);
        }
    }
    for(let line of lines){
        if (line.id && !current_lines.find(l => l.id == line.id)){
            delete line.id;
        }
    }
    return {
        to_remove,
        lines
    }
}

function cloneDomains(domains){
    let cloned = [];
    for(let i=0; i<domains.length; i++){
        let d = domains[i];
        if (Array.isArray(d)){
            cloned[i] = [d[0],d[1], d[2]]
        }else{
            cloned[i] = d;
        }
    }
    return cloned;
}

module.exports = {
    changes,
    isInDomains,
    moneyToText: DocTienBangChu,
    round,
    prepare_lines,
    cloneDomains,
}