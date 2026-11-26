/**
 * core/lib/module-path.js + module-registry.js + phần view dùng chúng (bản xeca-khovan: không có build_info)
 * (SPEC-integ-xeca-tach-goi §4.1, §4.2, §8.1).
 *
 * Quy ước config.modules: `transport` → modules/transport; `@scope/tên` → gói npm.
 */
const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const modulePath = require('template-core/lib/module-path');
const registry = require('template-core/lib/module-registry');
const View = require('template-core/lib/view');
const core = require('template-core');

const { createResolver, readSource, isPackage, moduleName, matches, ModulePathError } = modulePath;
const APP_DIR = path.resolve(__dirname, '../../..');
const PKG = '@liberico-ai/integ-xeca';

function write(file, content){
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
}

/** App giả: modules/<tên> và node_modules/<gói>. */
function makeApp({ localModules = [], packages = {} } = {}){
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'module-path-'));
    write(path.join(dir, 'package.json'), '{"name":"app","version":"1.0.0"}');
    for (const name of localModules) write(path.join(dir, 'modules', name, 'index.js'), 'module.exports = {};');
    for (const [pkgName, files] of Object.entries(packages)){
        for (const [rel, content] of Object.entries(files)) write(path.join(dir, 'node_modules', pkgName, rel), content);
    }
    return dir;
}

const pkgFiles = (version = '1.2.0', extra = {}) => Object.assign({
    'package.json': JSON.stringify({ name: PKG, version }), 'index.js': '',
}, extra);

describe('ModulePath entry naming', () => {
    it('should treat only @scope/name entries as packages', () => {
        assert.equal(isPackage(PKG), true);
        assert.equal(isPackage('transport'), false);
        assert.equal(isPackage('website/admin'), false);
    });

    it('should derive the short name from the part after the scope', () => {
        assert.equal(moduleName(PKG), 'integ-xeca');
        assert.equal(moduleName('transport'), 'transport');
        assert.equal(moduleName('website/admin'), 'website/admin');
    });

    it('should reject @ entries that are not @scope/name', () => {
        for (const bad of ['@integ-xeca', '@a/b/c', '@/x', '@a/']) {
            assert.throws(() => moduleName(bad), ModulePathError, bad);
        }
        assert.throws(() => moduleName(''), ModulePathError);
    });

    it('should match an entry by short name or by the full entry', () => {
        assert.equal(matches(PKG, 'integ-xeca'), true);
        assert.equal(matches(PKG, PKG), true);
        assert.equal(matches('transport', 'transport'), true);
        assert.equal(matches(PKG, 'transport'), false);
    });
});

describe('ModulePath resolve', () => {
    let dirs = [];
    const app = (opts) => { const d = makeApp(opts); dirs.push(d); return d; };
    afterEach(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); dirs = []; });

    it('should return modules/<name> for a plain entry', () => {
        const dir = app({ localModules: ['transport'] });
        assert.equal(createResolver({ appDir: dir }).resolve('transport'), path.join(dir, 'modules', 'transport'));
    });

    it('should keep nested names like website/admin under modules/', () => {
        const dir = app({ localModules: ['website/admin'] });
        assert.equal(createResolver({ appDir: dir }).resolve('website/admin'), path.join(dir, 'modules', 'website', 'admin'));
    });

    it('should return the installed package directory for an @scope/name entry', () => {
        const dir = app({ packages: { [PKG]: pkgFiles() } });
        const r = createResolver({ appDir: dir });
        const pkgDir = path.join(dir, 'node_modules', '@liberico-ai', 'integ-xeca');
        assert.equal(r.resolve(PKG), pkgDir);
        assert.equal(r.modelPath(PKG, 'xeca.link'), path.join(pkgDir, 'models', 'xeca.link'));
    });

    it('should find package views by the short name used in res.render("integ-xeca:...")', () => {
        const dir = app({ packages: { [PKG]: pkgFiles() } });
        const r = createResolver({ appDir: dir });
        r.resolve(PKG);
        assert.equal(r.viewsDir('integ-xeca'), path.join(dir, 'node_modules', '@liberico-ai', 'integ-xeca', 'views'));
    });

    it('should fall back to modules/<name>/views for a module not resolved yet', () => {
        const dir = app({});
        assert.equal(createResolver({ appDir: dir }).viewsDir('transport'), path.join(dir, 'modules', 'transport', 'views'));
    });

    it('should reject a package entry when modules/<name> still exists', () => {
        const dir = app({ localModules: ['integ-xeca'], packages: { [PKG]: pkgFiles() } });
        assert.throws(() => createResolver({ appDir: dir }).resolve(PKG),
            (e) => e instanceof ModulePathError && /cả modules\/integ-xeca và gói/.test(e.message));
    });

    it('should reject two entries with the same short name', () => {
        const dir = app({ packages: { [PKG]: pkgFiles() } });
        const r = createResolver({ appDir: dir });
        r.resolve(PKG);
        assert.throws(() => r.resolve('integ-xeca'), (e) => e instanceof ModulePathError && /cùng tên module/.test(e.message));
    });

    it('should reject a package entry that is not installed, pointing to npm install', () => {
        const dir = app({});
        assert.throws(() => createResolver({ appDir: dir }).resolve(PKG),
            (e) => e instanceof ModulePathError && /chưa cài/.test(e.message) && /npm install/.test(e.message));
    });

    it('should cache the result and allow resolving the same entry again', () => {
        const dir = app({ packages: { [PKG]: pkgFiles() } });
        const r = createResolver({ appDir: dir });
        const first = r.resolve(PKG);
        fs.rmSync(path.join(dir, 'node_modules'), { recursive: true });
        assert.equal(r.resolve(PKG), first);
    });
});

describe('ModulePath verifyExport', () => {
    const r = createResolver({ appDir: os.tmpdir() });

    it('should accept a package whose exported id matches the short name', () => {
        assert.doesNotThrow(() => r.verifyExport(PKG, { id: 'integ-xeca' }));
    });

    it('should reject a package whose exported id differs from the short name', () => {
        assert.throws(() => r.verifyExport('@liberico-ai/lilog-integ-xeca', { id: 'integ-xeca' }),
            (e) => e instanceof ModulePathError && /@scope\/integ-xeca/.test(e.message));
    });

    it('should not check plain modules/ entries or modules without id', () => {
        assert.doesNotThrow(() => r.verifyExport('transport', { id: 'tp' }));
        assert.doesNotThrow(() => r.verifyExport(PKG, {}));
    });
});

describe('ModulePath packaged (GET /version)', () => {
    let dir;
    beforeEach(() => {
        dir = makeApp({ packages: { [PKG]: pkgFiles('1.3.0', {
            'SOURCE': 'repo=git@example:xeca/integ.git\ntag=v1.3.0\ncommit=0123456789abcdef0123456789abcdef01234567\nimported_at=2026-11-26\n',
        }) } });
    });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    it('should report version, tag and commit of each package entry, keyed by short name', () => {
        const out = createResolver({ appDir: dir }).packaged(['transport', PKG]);
        assert.deepEqual(out, { 'integ-xeca': {
            package: PKG, version: '1.3.0', tag: 'v1.3.0', commit: '0123456789abcdef0123456789abcdef01234567',
        } });
    });

    it('should report an error for one package without failing the others', () => {
        const out = createResolver({ appDir: dir }).packaged([PKG, '@liberico-ai/missing']);
        assert.equal(out['integ-xeca'].version, '1.3.0');
        assert.match(out['@liberico-ai/missing'].error, /chưa cài/);
    });

    it('should return an empty object when nothing is packaged', () => {
        assert.deepEqual(createResolver({ appDir: dir }).packaged(['transport', 'system']), {});
        assert.deepEqual(createResolver({ appDir: dir }).packaged(undefined), {});
    });

    it('should treat a missing SOURCE file as no tag/commit', () => {
        assert.deepEqual(readSource(path.join(dir, 'nope', 'SOURCE')), {});
    });
});

describe('ModulePath default resolver on this repo (backward compatible)', () => {
    it('should resolve existing modules to modules/<name> as before', () => {
        assert.equal(modulePath.resolve('transport'), path.join(APP_DIR, 'modules', 'transport'));
        assert.equal(modulePath.viewsDir('system'), path.join(APP_DIR, 'modules', 'system', 'views'));
    });

    it('should find a module view through View lookup exactly where it was before', () => {
        const v = new View('transport:report/shipper', {
            defaultEngine: 'pug', engines: {},
            root: [path.join(APP_DIR, 'views'), path.join(APP_DIR, 'modules/:module/views')],
        });
        assert.equal(v.path, path.join(APP_DIR, 'modules', 'transport', 'views', 'report', 'shipper.pug'));
    });
});

describe('ModuleRegistry', () => {
    beforeEach(() => registry.clear());
    afterEach(() => registry.clear());

    it('should return the registered module object', () => {
        const tp = { name: 'transport', permissions: { CREATE_ORDER: { id: 'tp_create_torder' } } };
        registry.register('transport', tp);
        assert.equal(registry.get('transport'), tp);
        assert.equal(registry.has('transport'), true);
        assert.deepEqual(registry.names(), ['transport']);
    });

    it('should return undefined for a module not loaded', () => {
        assert.equal(registry.get('warehouse'), undefined);
        assert.equal(registry.has('warehouse'), false);
    });

    it('should be the same registry exposed as require("template-core").modules', () => {
        assert.equal(core.modules, registry);
    });
});
