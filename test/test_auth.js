const PRODUCT_CODE_CHAR_0 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const PRODUCT_CODE_CHAR_N = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
function IncreasePrefix(pre)
{
    let _chars = pre.split('');
    for (let i = _chars.length - 1; i >= 0; i--)
    {
        var _char = _chars[i];
        let _index;
        let Chars = i > 0 ? PRODUCT_CODE_CHAR_N : PRODUCT_CODE_CHAR_0;

        _index = Chars.indexOf(_char);
        if (_index < Chars.length - 1)
        {
            _index++;
            _chars[i] = Chars[_index];
            return _chars.join('');
        }else{
            _chars[i] = Chars[0];
        }
    }
    //console.log(pre.substr(0, _chars.length-1));
    return _chars.join('') + PRODUCT_CODE_CHAR_N[0];
}
let p= "Z9";
for(let i=0; i<100; i++){
    p = IncreasePrefix(p);
    console.log(p);
}
