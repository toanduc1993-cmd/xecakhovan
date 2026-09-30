/**
 * node-pg-migrate config — auto-loaded bởi CLI.
 * Lấy kết nối PG từ `config/` (dev.js hoặc $SA_CONFIG) giống app runtime,
 * nên `npm run migrate` không cần biến DATABASE_URL riêng.
 */
const conf = require('./config');
const pg = (conf.database && conf.database.pg) || {};

// host có thể là 'postgresql://host' hoặc 'host' trần — bóc tách ra hostname sạch.
const rawHost = String(pg.host || 'localhost');
const host = rawHost.replace(/^postgres(ql)?:\/\//, '').replace(/\/.*$/, '');
const port = pg.port || 5432;
const user = encodeURIComponent(pg.user || '');
const pass = encodeURIComponent(pg.password || '');
const dbname = pg.database || '';
const auth = user ? `${user}:${pass}@` : '';
// SSL: CLI node-pg-migrate đọc DATABASE_URL (không đọc `ssl` bên dưới) -> phải mã hoá vào sslmode.
// ssl.rejectUnauthorized === false -> 'no-verify' (chứng chỉ tự ký), còn lại -> 'require'.
let sslmode = '';
if (pg.ssl){
    sslmode = (typeof pg.ssl === 'object' && pg.ssl.rejectUnauthorized === false) ? '?sslmode=no-verify' : '?sslmode=require';
}
const databaseUrl = `postgresql://${auth}${host}:${port}/${dbname}${sslmode}`;

module.exports = {
    databaseUrl,
    ssl: pg.ssl || false,
    migrationsTable: 'pgmigrations',
    dir: 'migrations',
    migrationFileLanguage: 'js',
    checkOrder: true,
};
