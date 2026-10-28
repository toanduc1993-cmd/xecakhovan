/**
 * In chứng từ ra tệp (PDF) để trả qua API hoặc tải về (SPEC-ycbs01 §8): dùng chung tiến trình in của core
 * (core/db/models/excel-worker.js) với mẫu trong danh mục Mẫu In (res_printable theo category), nhưng ghi ra tệp tạm
 * thay vì stream HTTP — API tokhai trả base64 cho Lilog.
 */
const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {printTemplateKey} = require('template-core/services/storage');

const WORKER = path.resolve(__dirname, '../../../core/db/models/excel-worker.js');
const TIMEOUT_MS = 30 * 1000; // YCBS-01 §5.3: tối đa 30 giây

/** Mẫu in đầu tiên của danh mục; tệp mẫu lấy về local (storage ngoài thì tải về cache). */
async function loadTemplate(db, category){
    const rs = await db.pool.query('SELECT * FROM res_printable WHERE category = $1 ORDER BY id LIMIT 1', [category]);
    const tpl = rs.rows[0];
    if (!tpl) throw new Error(`Chưa có mẫu in cho danh mục ${category}`);
    const parse = v => (typeof v === 'string' ? JSON.parse(v || 'null') : v);
    const key = printTemplateKey(tpl.template);
    const file = key && db.app.storage ? await db.app.storage.toLocalFile(key) : path.resolve(tpl.template);
    return Object.assign({}, tpl, {template: file, definition: parse(tpl.definition) || [], read_options: parse(tpl.read_options) || {}});
}

/**
 * @param {object} db
 * @param {string} category danh mục mẫu in
 * @param {object} data bản ghi in
 * @param {{copies?: Array<{cell, text, name}>, format?: 'pdf'|'excel'}} [opts]
 * @returns {Promise<{buffer: Buffer, sha256: string}>}
 */
async function render(db, category, data, opts = {}){
    const template = await loadTemplate(db, category);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kv-print-'));
    const filepath = path.join(dir, 'out');
    try {
        await new Promise((resolve, reject) => {
            const child = cp.fork(WORKER);
            let lastError = null;
            const timer = setTimeout(() => {
                child.kill('SIGKILL');
                reject(new Error('In chứng từ quá 30 giây'));
            }, TIMEOUT_MS);
            child.on('message', m => { lastError = m && m.message; });
            child.on('exit', code => {
                clearTimeout(timer);
                if (code === 0) resolve();
                else reject(new Error(`In chứng từ lỗi${lastError ? `: ${lastError}` : ` (mã ${code})`}`));
            });
            child.send({print_template: true, template, data, filepath, copies: opts.copies, opts: {format: opts.format || 'pdf'}});
        });
        const buffer = await fs.promises.readFile(filepath);
        return {buffer, sha256: crypto.createHash('sha256').update(buffer).digest('hex')};
    } finally {
        fs.promises.rm(dir, {recursive: true, force: true}).catch(() => {});
    }
}

module.exports = {render, loadTemplate};
