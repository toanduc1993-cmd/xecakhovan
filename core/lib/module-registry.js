/**
 * Danh bạ module đã nạp: tên trong `config.modules` → object export của module đó.
 *
 * Module (nhất là module nạp từ gói npm) lấy module khác QUA ĐÂY, không `require('../transport')`
 * theo đường dẫn tương đối — đường dẫn đó gãy khi module không nằm trong `modules/`.
 *
 *     const core = require('template-core');
 *     const tp = core.modules.get('transport');   // gọi LÚC CHẠY, không gọi lúc require file
 *
 * core/module.js đăng ký theo thứ tự `config.modules`: lúc một module đang được require thì các
 * module đứng sau nó chưa có ở đây. (SPEC-integ-xeca-tach-goi §4.2)
 */
const registry = new Map();

function register(name, mod){
    registry.set(name, mod);
}

/** @returns {object|undefined} */
function get(name){
    return registry.get(name);
}

function has(name){
    return registry.has(name);
}

function names(){
    return Array.from(registry.keys());
}

/** Chỉ dùng trong test. */
function clear(){
    registry.clear();
}

module.exports = {register, get, has, names, clear};
