/**
 * Nơi DUY NHẤT quyết định thư mục của một module trong `config.modules`.
 *
 * Quy ước của mục trong `config.modules` (SPEC-integ-xeca-tach-goi §4.1):
 *   - `transport`, `website/admin`      → thư mục `modules/<tên>` (như trước nay)
 *   - `@liberico-ai/integ-xeca`         → gói npm đúng tên đó, tìm trong node_modules
 *
 * Mục bắt đầu bằng `@` là gói npm có scope. Tên ngắn của module = phần sau dấu `/`
 * (`integ-xeca`) — dùng cho tên view (`integ-xeca:links`), registry, `setup.js --module`.
 * Vì vậy gói phải đặt tên `@<scope>/<id module>`; core/module.js kiểm `id` export ra khớp.
 *
 * Báo lỗi ngay, không tự chọn:
 *   - gói `@x/integ-xeca` trong khi vẫn còn `modules/integ-xeca` (bản cũ sót lại sẽ chạy nhầm);
 *   - hai mục ra cùng tên ngắn (`integ-xeca` và `@x/integ-xeca`);
 *   - gói khai mà chưa cài.
 *
 * fs/require.resolve đồng bộ ở đây là có chủ đích: chỉ chạy lúc boot (core/module.js, script
 * CLI) và kết quả được nhớ; view lookup trong request chỉ đọc cache.
 */
const fs = require('fs');
const path = require('path');

const APP_DIR = path.resolve(__dirname, '../..');
const SCOPED_RE = /^@[^/\s]+\/[^/\s]+$/;

class ModulePathError extends Error {
    constructor(message){
        super(message);
        this.name = 'ModulePathError';
    }
}

/** Mục `@scope/tên` = gói npm. */
function isPackage(entry){
    return typeof entry === 'string' && entry.startsWith('@');
}

/** Tên ngắn: `@liberico-ai/integ-xeca` → `integ-xeca`; `transport` → `transport`. */
function moduleName(entry){
    if (typeof entry !== 'string' || !entry) throw new ModulePathError('Tên module rỗng');
    if (!isPackage(entry)) return entry;
    if (!SCOPED_RE.test(entry)){
        throw new ModulePathError(`"${entry}": mục bắt đầu bằng @ phải là tên gói dạng @scope/tên`);
    }
    return entry.slice(entry.indexOf('/') + 1);
}

/** `arg` (tên ngắn hoặc nguyên mục) có chỉ đúng mục `entry` trong config không. */
function matches(entry, arg){
    return entry === arg || moduleName(entry) === arg;
}

function isDir(p){
    try {
        return fs.statSync(p).isDirectory();
    } catch (e){
        if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false;
        throw new ModulePathError(`Không kiểm tra được ${p}: ${e.message}`);
    }
}

/**
 * @param {object} [opts]
 * @param {string} [opts.appDir] thư mục gốc app (mặc định: repo chứa core/)
 */
function createResolver(opts = {}){
    const appDir = opts.appDir || APP_DIR;
    const modulesDir = path.join(appDir, 'modules');
    const byName = new Map();   // tên ngắn → {entry, dir}

    function packageDir(entry){
        try {
            return path.dirname(require.resolve(entry + '/package.json', {paths: [appDir]}));
        } catch (e){
            throw new ModulePathError(`Gói module "${entry}" chưa cài (chạy npm install): ${e.message}`);
        }
    }

    /** Thư mục tuyệt đối của mục `entry` trong config.modules. */
    function resolve(entry){
        const name = moduleName(entry);
        const known = byName.get(name);
        if (known){
            if (known.entry !== entry){
                throw new ModulePathError(`"${known.entry}" và "${entry}" cùng tên module "${name}" — chỉ giữ một`);
            }
            return known.dir;
        }
        const local = path.join(modulesDir, name);
        let dir = local;
        if (isPackage(entry)){
            if (isDir(local)){
                throw new ModulePathError(`Module "${name}" có ở cả modules/${name} và gói "${entry}" — xoá một bên`);
            }
            dir = packageDir(entry);
        }
        byName.set(name, {entry, dir});
        return dir;
    }

    /**
     * Thư mục view theo TÊN NGẮN (phần trước `:` trong `res.render('integ-xeca:links')`).
     * Module chưa resolve (không có trong config) → `modules/<tên>/views` như trước.
     */
    function viewsDir(name){
        const known = byName.get(moduleName(name));
        return path.join(known ? known.dir : path.join(modulesDir, name), 'views');
    }

    function modelPath(entry, model){
        return path.join(resolve(entry), 'models', model);
    }

    /**
     * Gói phải tên `@scope/<id module>`: tên view, quyền, registry đều theo id. Lệch thì
     * view `integ-xeca:...` không tìm thấy — báo ngay lúc boot thay vì lỗi khi mở màn.
     */
    function verifyExport(entry, mod){
        if (!isPackage(entry) || !mod || mod.id === undefined) return;
        const name = moduleName(entry);
        if (mod.id !== name){
            throw new ModulePathError(`Gói "${entry}" export id "${mod.id}" — tên gói phải là @scope/${mod.id}`);
        }
    }

    /**
     * Thông tin các module nạp từ gói — cho GET /version: `version` trong package.json của
     * gói + `tag`/`commit` trong file SOURCE (do script cập nhật ghi). Lỗi một gói không làm
     * hỏng cả /version: ghi `error` cho gói đó.
     */
    function packaged(entries){
        const out = {};
        for (const entry of entries || []){
            if (!isPackage(entry)) continue;
            const info = {package: entry, version: null, tag: null, commit: null};
            try {
                const dir = resolve(entry);
                info.version = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || null;
                Object.assign(info, readSource(path.join(dir, 'SOURCE')));
                out[moduleName(entry)] = info;
            } catch (e){
                info.error = e.message;
                out[entry] = info;
            }
        }
        return out;
    }

    return {resolve, viewsDir, modelPath, verifyExport, packaged};
}

/** File SOURCE dạng `key=value` mỗi dòng. Không có file → không có tag/commit. */
function readSource(file){
    let text;
    try {
        text = fs.readFileSync(file, 'utf8');
    } catch (e){
        if (e.code === 'ENOENT') return {};
        throw e;
    }
    const out = {};
    for (const line of text.split('\n')){
        const m = /^\s*(tag|commit)\s*=\s*(\S+)\s*$/.exec(line);
        if (m) out[m[1]] = m[2];
    }
    return out;
}

const defaultResolver = createResolver();

module.exports = Object.assign({}, defaultResolver, {
    createResolver, readSource, isPackage, moduleName, matches, ModulePathError,
});
