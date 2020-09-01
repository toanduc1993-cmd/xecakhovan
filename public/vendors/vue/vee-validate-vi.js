// const messages = {
//   _default: (field) => `Giá trị của ${field} không đúng.`,
//   after: (field, [target]) => `${field} phải xuất hiện sau ${target}.`,
//   alpha_dash: (field) => `${field} có thể chứa các kí tự chữ (A-Z a-z), số (0-9), gạch ngang (-) và gạch dưới (_).`,
//   alpha_num: (field) => `${field} chỉ có thể chứa các kí tự chữ và số.`,
//   alpha_spaces: (field) => `${field} chỉ có thế chứa các kí tự và khoảng trắng`,
//   alpha: (field) => `${field} chỉ có thể chứa các kí tự chữ.`,
//   before: (field, [target]) => `${field} phải xuất hiện trước ${target}.`,
//   between: (field, [min, max]) => `${field} phải có giá trị nằm trong khoảng giữa ${min} và ${max}.`,
//   confirmed: (field, [confirmedField]) => `${field} khác với ${confirmedField}.`,
//   credit_card: (field) => `Đã điền ${field} không chính xác.`,
//   date_between: (field, [min, max]) => `${field} phải có giá trị nằm trong khoảng giữa  ${min} và ${max}.`,
//   date_format: (field, [format]) => `${field} phải có giá trị dưới định dạng ${format}.`,
//   decimal: (field, [decimals = '*'] = []) => `${field} chỉ có thể chứa các kí tự số và dấu thập phân ${decimals === '*' ? '' : decimals}.`,
//   digits: (field, [length]) => `Trường ${field} chỉ có thể chứa các kí tự số và bắt buộc phải có độ dài là ${length}.`,
//   dimensions: (field, [width, height]) => `${field} phải có chiều rộng ${width} pixels và chiều cao ${height} pixels.`,
//   email: (field) => `${field} phải là một địa chỉ email hợp lệ.`,
//   ext: (field) => `${field} phải là một tệp.`,
//   image: (field) => `Trường ${field} phải là một ảnh.`,
//   included: (field) => `${field} phải là một giá trị.`,
//   ip: (field) => `${field} phải là một địa chỉ ip hợp lệ.`,
//   max: (field, [length]) => `${field} không thể có nhiều hơn ${length} kí tự.`,
//   max_value: (field, [max]) => `${field} phải nhỏ hơn hoặc bằng ${max}.`,
//   mimes: (field) => `${field} phải chứa kiểu tệp phù hợp.`,
//   min: (field, [length]) => `${field} phải chứa ít nhất ${length} kí tự.`,
//   min_value: (field, [min]) => `${field} phải lớn hơn hoặc bằng ${min}.`,
//   excluded: (field) => `${field} phải chứa một giá trị hợp lệ.`,
//   numeric: (field) => `${field} chỉ có thể có các kí tự số.`,
//   regex: (field) => `${field} có định dạng không đúng.`,
//   required: (field) => `${field} là bắt buộc.`,
//   size: (field, [size]) => `${field} chỉ có thể chứa tệp nhỏ hơn ${formatFileSize(size)}.`,
//   url: (field) => `${field} không phải là một địa chỉ URL hợp lệ.`
// };
'use strict';var _slicedToArray=function(){function a(b,c){var d=[],e=!0,f=!1,g=void 0;try{for(var j,h=b[Symbol.iterator]();!(e=(j=h.next()).done)&&(d.push(j.value),!(c&&d.length===c));e=!0);}catch(k){f=!0,g=k}finally{try{!e&&h['return']&&h['return']()}finally{if(f)throw g}}return d}return function(b,c){if(Array.isArray(b))return b;if(Symbol.iterator in Object(b))return a(b,c);throw new TypeError('Invalid attempt to destructure non-iterable instance')}}(),messages={_default:function _default(a){return'Gi\xE1 tr\u1ECB c\u1EE7a '+a+' kh\xF4ng \u0111\xFAng.'},after:function after(a,_ref){var _ref2=_slicedToArray(_ref,1),b=_ref2[0];return a+' ph\u1EA3i xu\u1EA5t hi\u1EC7n sau '+b+'.'},alpha_dash:function alpha_dash(a){return a+' c\xF3 th\u1EC3 ch\u1EE9a c\xE1c k\xED t\u1EF1 ch\u1EEF (A-Z a-z), s\u1ED1 (0-9), g\u1EA1ch ngang (-) v\xE0 g\u1EA1ch d\u01B0\u1EDBi (_).'},alpha_num:function alpha_num(a){return a+' ch\u1EC9 c\xF3 th\u1EC3 ch\u1EE9a c\xE1c k\xED t\u1EF1 ch\u1EEF v\xE0 s\u1ED1.'},alpha_spaces:function alpha_spaces(a){return a+' ch\u1EC9 c\xF3 th\u1EBF ch\u1EE9a c\xE1c k\xED t\u1EF1 v\xE0 kho\u1EA3ng tr\u1EAFng'},alpha:function alpha(a){return a+' ch\u1EC9 c\xF3 th\u1EC3 ch\u1EE9a c\xE1c k\xED t\u1EF1 ch\u1EEF.'},before:function before(a,_ref3){var _ref4=_slicedToArray(_ref3,1),b=_ref4[0];return a+' ph\u1EA3i xu\u1EA5t hi\u1EC7n tr\u01B0\u1EDBc '+b+'.'},between:function between(a,_ref5){var _ref6=_slicedToArray(_ref5,2),b=_ref6[0],c=_ref6[1];return a+' ph\u1EA3i c\xF3 gi\xE1 tr\u1ECB n\u1EB1m trong kho\u1EA3ng gi\u1EEFa '+b+' v\xE0 '+c+'.'},confirmed:function confirmed(a,_ref7){var _ref8=_slicedToArray(_ref7,1),b=_ref8[0];return a+' kh\xE1c v\u1EDBi '+b+'.'},credit_card:function credit_card(a){return'\u0110\xE3 \u0111i\u1EC1n '+a+' kh\xF4ng ch\xEDnh x\xE1c.'},date_between:function date_between(a,_ref9){var _ref10=_slicedToArray(_ref9,2),b=_ref10[0],c=_ref10[1];return a+' ph\u1EA3i c\xF3 gi\xE1 tr\u1ECB n\u1EB1m trong kho\u1EA3ng gi\u1EEFa  '+b+' v\xE0 '+c+'.'},date_format:function date_format(a,_ref11){var _ref12=_slicedToArray(_ref11,1),b=_ref12[0];return a+' ph\u1EA3i c\xF3 gi\xE1 tr\u1ECB d\u01B0\u1EDBi \u0111\u1ECBnh d\u1EA1ng '+b+'.'},decimal:function decimal(a){var _ref13=1<arguments.length&&arguments[1]!==void 0?arguments[1]:[],_ref14=_slicedToArray(_ref13,1),_ref14$=_ref14[0],b=_ref14$===void 0?'*':_ref14$;return a+' ch\u1EC9 c\xF3 th\u1EC3 ch\u1EE9a c\xE1c k\xED t\u1EF1 s\u1ED1 v\xE0 d\u1EA5u th\u1EADp ph\xE2n '+('*'===b?'':b)+'.'},digits:function digits(a,_ref15){var _ref16=_slicedToArray(_ref15,1),b=_ref16[0];return'Tr\u01B0\u1EDDng '+a+' ch\u1EC9 c\xF3 th\u1EC3 ch\u1EE9a c\xE1c k\xED t\u1EF1 s\u1ED1 v\xE0 b\u1EAFt bu\u1ED9c ph\u1EA3i c\xF3 \u0111\u1ED9 d\xE0i l\xE0 '+b+'.'},dimensions:function dimensions(a,_ref17){var _ref18=_slicedToArray(_ref17,2),b=_ref18[0],c=_ref18[1];return a+' ph\u1EA3i c\xF3 chi\u1EC1u r\u1ED9ng '+b+' pixels v\xE0 chi\u1EC1u cao '+c+' pixels.'},email:function email(a){return a+' ph\u1EA3i l\xE0 m\u1ED9t \u0111\u1ECBa ch\u1EC9 email h\u1EE3p l\u1EC7.'},ext:function ext(a){return a+' ph\u1EA3i l\xE0 m\u1ED9t t\u1EC7p.'},image:function image(a){return'Tr\u01B0\u1EDDng '+a+' ph\u1EA3i l\xE0 m\u1ED9t \u1EA3nh.'},included:function included(a){return a+' ph\u1EA3i l\xE0 m\u1ED9t gi\xE1 tr\u1ECB.'},ip:function ip(a){return a+' ph\u1EA3i l\xE0 m\u1ED9t \u0111\u1ECBa ch\u1EC9 ip h\u1EE3p l\u1EC7.'},max:function max(a,_ref19){var _ref20=_slicedToArray(_ref19,1),b=_ref20[0];return a+' kh\xF4ng th\u1EC3 c\xF3 nhi\u1EC1u h\u01A1n '+b+' k\xED t\u1EF1.'},max_value:function max_value(a,_ref21){var _ref22=_slicedToArray(_ref21,1),b=_ref22[0];return a+' ph\u1EA3i nh\u1ECF h\u01A1n ho\u1EB7c b\u1EB1ng '+b+'.'},mimes:function mimes(a){return a+' ph\u1EA3i ch\u1EE9a ki\u1EC3u t\u1EC7p ph\xF9 h\u1EE3p.'},min:function min(a,_ref23){var _ref24=_slicedToArray(_ref23,1),b=_ref24[0];return a+' ph\u1EA3i ch\u1EE9a \xEDt nh\u1EA5t '+b+' k\xED t\u1EF1.'},min_value:function min_value(a,_ref25){var _ref26=_slicedToArray(_ref25,1),b=_ref26[0];return a+' ph\u1EA3i l\u1EDBn h\u01A1n ho\u1EB7c b\u1EB1ng '+b+'.'},excluded:function excluded(a){return a+' ph\u1EA3i ch\u1EE9a m\u1ED9t gi\xE1 tr\u1ECB h\u1EE3p l\u1EC7.'},numeric:function numeric(a){return a+' ch\u1EC9 c\xF3 th\u1EC3 c\xF3 c\xE1c k\xED t\u1EF1 s\u1ED1.'},regex:function regex(a){return a+' c\xF3 \u0111\u1ECBnh d\u1EA1ng kh\xF4ng \u0111\xFAng.'},required:function required(a){return a+' l\xE0 b\u1EAFt bu\u1ED9c.'},size:function size(a,_ref27){var _ref28=_slicedToArray(_ref27,1),b=_ref28[0];return a+' ch\u1EC9 c\xF3 th\u1EC3 ch\u1EE9a t\u1EC7p nh\u1ECF h\u01A1n '+formatFileSize(b)+'.'},url:function url(a){return a+' kh\xF4ng ph\u1EA3i l\xE0 m\u1ED9t \u0111\u1ECBa ch\u1EC9 URL h\u1EE3p l\u1EC7.'}};
const locale = {
  name: 'vi',
  messages,
  attributes: {}
};
VeeValidate.Validator.localize({ [locale.name]: locale });