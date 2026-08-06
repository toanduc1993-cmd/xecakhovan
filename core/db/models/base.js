const utils = require('../utils');
const moment = require('moment');
const EventEmitter = require('events');
const crypto = require('crypto');

const DATATYPES = {
    SERIAL: "serial",
    BIG_SERIAL: "bigserial",
    INTEGER: "integer",
    SMALLINT: "SMALLINT",
    BIGINT: "int8",
    TEXT: "TEXT",
    TIMESTAMPTZ: "timestamptz",
    SHORT_STRING: "VARCHAR(50)",
    STRING: "VARCHAR(250)",
    STRING_LONG: "VARCHAR(1250)",
    BOOLEAN: "BOOLEAN",
    FLOAT12: "FLOAT(12)",
    FLOAT: "FLOAT",
    JSON: "JSON",
    JSONB: "JSONB",
    PERCENT: "NUMERIC(5,2)",
    PERCENT_HIGH_PRECISION: "NUMERIC(8,6)",
    DECIMAL: "NUMERIC(12,2)",
    DECIMAL_3: "NUMERIC(13,3)",
    MONEY_VND: "NUMERIC(19,2)",
    TSVECTOR: "TSVECTOR",
    DATE: "DATE",
    ARRAY_INT: "integer[]",
}
/**
 * Copy from pg source code
 * @param {*} str 
 * @returns 
 */
function escapeIdentifier(str) {
    return utils.escapeIdentifier(str);
}

const ALLOW_FUNCTIONS = ['max', 'min', 'sum', 'avg', 'count', 'date',
    'count_distinct',
    'date_trunc_day', 
    'date_trunc_month',
    'date_trunc_week',
    'date_trunc_year',
    'extract_week',
    'age',
];

class Model extends EventEmitter {
    constructor(tableName, fields, db) {
        super();
        this.pool = db.pool;
        this.db = db;
        this.log = db.app.logger;
        this.tableName = tableName;
        this.fields = fields;
        this.fields.updated_at = { datatype: DATATYPES.TIMESTAMPTZ, required: true, importable: false, label: "Ngày cập nhật", default: 'NOW()' }
        this.fields.created_at = { datatype: DATATYPES.TIMESTAMPTZ, required: true, importable: false, label: "Ngày tạo", default: 'NOW()' }
        this.columns = Object.keys(fields).filter(c => !c.sql);
        this.primaryKeys = [];

        //selectable is deprecated.
        //planned removed in next 3 version.
        this.selectable = Object.keys(fields);
        this.selectable.push(`${tableName}.*`);
        for (let c of this.columns) {
            let field = this.fields[c];
            this.selectable.push(`${tableName}.${c}`);
            if (this.fields[c].pk) {
                this.primaryKeys.push(c);
            }
            if (field.relationship && field.relationship.model) {
                if (field.relationship.model === "self") {
                    field.relationship.model = this;
                }
                if (typeof field.relationship.model === 'string') {
                    try {
                        let _model = db.getModel(field.relationship.model);
                        field.relationship.model = _model;
                    } catch (e) {
                        //neu model chua duoc dang ky?
                        continue;
                    }
                }
                let fields = this.fields[c].relationship.model.columns;
                this.fields[c].relationship.to = this.fields[c].relationship.model.tableName;
                this.selectable = this.selectable.concat(fields.map(f => c + "." + f))
            }
        }

        Object.defineProperty(this, "user", {
            configurable: false,
            get: function(){
                //user trong context cua instance co uu tien cao hon
                //vi doi khi can switch context
                if (this.context && this.context.user){
                    return this.context.user;
                }
                const ctx = this.db.app.getContext() || this.context;
                if (ctx && ctx.user){
                    return ctx.user;
                }
                return false;
            }
        })
    }

    compare(b) {
        if (this._depends_on && this._depends_on.includes(b.name)) {
            return -1;
        }
        if (b._depends_on && b._depends_on.includes(this.name)) {
            return 1;
        }
        if (this._depends_on && !b._depends_on) {
            return -1;
        }
        if (b._depends_on && !this._depends_on) {
            return 1;
        }
        return 0;
    }

    importable_fields() {
        return this.columns.filter(c => !c.computed).map(c => {
            if (this.fields[c].importable !== false) {
                return {
                    field: c, label: this.fields[c].label || c,
                    required: this.fields[c].required
                }
            }
            return undefined;
        }).filter(c => c != null);
    }

    get_fields(opts) {
        let fields = this.columns.filter(c => !c.computed).map(c => {
            let f = this.fields[c];
            let r = {
                name: c,
                fullname: this.tableName + "." + c,
                label: f.label,
                datatype: f.datatype,
                options: f.options
            }
            if (f.relationship && f.relationship.model) {
                r.relationship = f.relationship.model.name;
                r.relationship_label = f.relationship.label || 'name';
            }
            return r;
        });

        return fields;
    }

    permissions() {
        this._base_permissions();
    }

    _base_permissions() {
        return {
            read: `model_${this.tableName.replace(/_/g, '.')}_read`,
            write: `model_${this.tableName.replace(/_/g, '.')}_write`,
            get_fields: true
        }
    }

    async _drop() {
        return this.pool.query(`DROP TABLE IF EXISTS ${this.tableName} CASCADE;`);
    }
    async _create_table() {

        let sql = `CREATE TABLE IF NOT EXISTS ${this.tableName} (\n`;
        let columns = this.columns;
        let defs = [];
        let constaints = [];
        let primaryKeys = [];
        for (let i = 0; i < columns.length; i++) {
            let column = columns[i];
            let field = this.fields[columns[i]];
            if (field.computed && field.sql) continue;
            let _definition = `${columns[i]} ${field.datatype}`;
            if (field.unique) { _definition += " UNIQUE" }
            if (field.required || field.pk) { _definition += " NOT NULL" }
            if (field.default) { _definition += " DEFAULT " + field.default }
            if (field.pk) { primaryKeys.push(column) }
            defs.push(_definition);

            if (field.relationship) {
                constaints.push(`CONSTRAINT ${this.tableName}_${column}_fkey FOREIGN KEY (${column})
                    REFERENCES ${field.relationship.to} (${field.relationship.field || 'id'})  MATCH SIMPLE
                    ON UPDATE ${field.relationship.onupdate || 'NO ACTION'} ON DELETE ${field.relationship.ondelete || 'NO ACTION'}`);
            }
        }
        constaints.unshift(`PRIMARY KEY (${primaryKeys.join(',')})`);
        sql += defs.join(',\n');
        if (this._unique && Array.isArray(this._unique)) {
            sql += `,\nUNIQUE(${this._unique.join(', ')})`
        }
        sql += ",\n" + constaints.join(',\n');
        sql += ")";
        //CREATE TABLE IF NOT EXISTS là no-op khi bảng đã có -> chỉ báo khi bảng thật sự mới.
        if (this.db.dryrun) {
            let rs = await this.pool.query({
                text: `SELECT to_regclass($1) IS NULL as is_new`, values: [this.tableName]
            });
            this._dryrun_new_table = rs.rows[0].is_new;
            if (this._dryrun_new_table) { console.log(`${this.name} CREATE TABLE ${this.tableName}`); }
            return;
        }
        await this.pool.query(sql);
    }

    /**
     * db.dryrun (setup.js db --sync --dryrun): in thay đổi thay vì chạy, đánh dấu lệnh làm
     * mất dữ liệu. Chỉ áp cho sync — init/drop vốn đã là xoá và tạo lại.
     */
    _print_dryrun(sql) {
        const danger = /^(DROP\s+COLUMN|DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)/i;
        for (let stmt of sql.split(';').map(s => s.trim()).filter(Boolean)) {
            //Bỏ tiền tố ALTER TABLE <bảng> cho gọn — tên model đã đứng đầu dòng.
            let change = stmt.replace(/^ALTER\s+TABLE\s+\S+\s+/i, '').replace(/\s+/g, ' ');
            let loss = danger.test(change);
            if (loss) { this.db.dryrun_loss = (this.db.dryrun_loss || 0) + 1; }
            console.log(`${this.name} ${change}${loss ? '   !! MẤT DỮ LIỆU' : ''}`);
        }
    }
    async init() {
        this.log.info(`Drops and create table ${this.tableName}`);
        await this._drop();
        await this._create_table();
    }

    async sync() {
        await this._create_table();
        //TODO: constraints, etc...
        //This function can only add or modify column.
        this.log.info(`Synchronize table ${this.tableName}`);
        let current = await this.pool.query(`select column_name, udt_name, character_maximum_length, is_nullable,
        numeric_precision, numeric_scale
        from INFORMATION_SCHEMA.COLUMNS where table_name = '${this.tableName}';`);
        let sql = "";
        let dtmap = {
            'serial': 'int4',
            'integer': 'int4',
            'smallint': 'int2',
            'boolean': 'bool',
            'float': 'float8',
            'bigserial': 'int8',
            'integer[]': '_int4',
        }
        let dbColumns = current.rows;
        //drop column
        for (let i = 0; i < dbColumns.length; i++) {
            let dbColumn = dbColumns[i];
            if (!this.columns.includes(dbColumn.column_name)) {
                sql += `ALTER TABLE ${this.tableName} DROP COLUMN ${dbColumn.column_name};\n`
            }
        }
        //find new column
        for (let i = 0; i < this.columns.length; i++) {
            let column = this.columns[i];
            let field = this.fields[column];
            if (field.computed && field.sql) continue;
            let dbColumn = dbColumns.find(p => p.column_name == column);
            if (dbColumn) {
                let dt = "";
                if (dtmap[field.datatype.toLowerCase()]) {
                    dt = dtmap[field.datatype.toLowerCase()]
                } else {
                    dt = field.datatype;
                }
                let dt2 = dbColumn.udt_name;
                switch (dbColumn.udt_name) {
                    case 'numeric':
                        dt2 += `(${dbColumn.numeric_precision},${dbColumn.numeric_scale})`;
                        break;
                    default:
                        if (dbColumn.character_maximum_length > 0) {
                            dt2 += `(${dbColumn.character_maximum_length})`;
                        }
                        break;
                }
                if (dt.toLowerCase() != dt2.toLowerCase()) {
                    sql += `ALTER TABLE ${this.tableName} ALTER COLUMN ${column} TYPE ${dt};\n`
                }
                if (dbColumn.is_nullable == 'YES' && field.required) {
                    sql += `ALTER TABLE ${this.tableName} ALTER COLUMN ${column} SET NOT NULL;\n`
                }
                if (dbColumn.is_nullable == 'NO' && field.required === false) {
                    sql += `ALTER TABLE ${this.tableName} ALTER COLUMN ${column} SET NULL;\n`
                }
                //TODO: sync constaints
            } else {
                sql += `ALTER TABLE ${this.tableName} ADD COLUMN ${column} ${field.datatype}`;
                if (field.unique) { sql += " UNIQUE" }
                if (field.required || field.pk) {
                    let _default = "";
                    if (field.default) {
                        _default = field.default;
                    } else {
                        switch (field.datatype.toLowerCase()) {
                            case 'boolean':
                            case 'bool':
                                _default = "false";
                                break;
                            case 'integer': _default = "0"; break;
                            case 'timestamptz': _default = "CURRENT_TIMESTAMP"; break;
                            case 'float':
                            case 'smallint':
                            case 'int2':
                            case 'numeric(4,2)':
                            case 'float(12)': _default = "0"; break;
                            default: _default = "'nil'"; break;

                        }
                    }
                    sql += ` NOT NULL DEFAULT ${_default}`;
                }
                sql += ";\n";
            }
        }
        this.log.debug({sql}, 'query');
        if (!sql) return;
        //Bảng mới: đã báo 1 dòng CREATE TABLE, khỏi liệt kê lại từng cột.
        if (this.db.dryrun) { return this._dryrun_new_table ? undefined : this._print_dryrun(sql); }
        return this.pool.query(sql);
    }

    _create_select_fields(options) {
        let sql = this.tableName + '.*';
        if (options.fields){
            let fields = options.fields;
            let select_fields = fields.map(field => {
                if (field == "*") {
                    return this.tableName + ".*";
                }
                if (typeof field == "string") {
                    let _f = escapeIdentifier(field);
                    if (field.indexOf(this.tableName + ".") == 0) {
                        let as = field.replace(`${this.tableName}.`, '');
                        if (this.fields[as] && this.fields[as].sql){
                            _f = this.fields[as].sql;
                        }
                        if (as == '*') {
                            return this.tableName + ".*";
                        }
                        return `${_f} as ${utils.escapeAs(field.replace(`${this.tableName}.`, ''))}`
                    }
                    if (field.indexOf('.') > 0) {
                        return `${_f} as ${utils.escapeAs(field.replace('_id.id', '_id').replace('.', '_'))}`
                    }
                    return _f;
                } else if (typeof field == "object") {
                    let _f = escapeIdentifier(field.col);
                    if (_f.indexOf(".") < 0) {
                        _f = this.tableName + "." + _f;
                    }
                    let colname = field.col.indexOf(this.tableName + ".") == 0 ? field.col.replace(`${this.tableName}.`, '') : field.col;
                    if (this.fields[colname] && this.fields[colname].sql){
                        _f = this.fields[colname].sql;
                    }
                    if (field.func && ALLOW_FUNCTIONS.includes(field.func.toLowerCase())) {
                        switch (field.func.toLowerCase()){
                            case 'date_trunc_day': _f = `DATE_TRUNC('Day', ${_f} at time zone 'Asia/Ho_Chi_Minh')`; break;
                            case 'date_trunc_week': _f = `DATE_TRUNC('Week', ${_f} at time zone 'Asia/Ho_Chi_Minh')`; break;
                            case 'date_trunc_month': _f = `DATE_TRUNC('Month', ${_f} at time zone 'Asia/Ho_Chi_Minh')`; break;
                            case 'date_trunc_year': _f = `DATE_TRUNC('Year', ${_f} at time zone 'Asia/Ho_Chi_Minh')`; break;
                            case 'extract_week': _f = `EXTRACT(WEEK FROM ${_f} at time zone 'Asia/Ho_Chi_Minh')`; break;
                            case 'age': _f = `NOW()::date - ${_f}::date`; break;
                            case 'sum': _f = `SUM(COALESCE(${_f}, 0))`; break;
                            case 'count_distinct': _f = `COUNT (DISTINCT ${_f})`; break;
                            default:
                                _f = `${field.func}(${_f})`;
                            break;
                        }
                    }
                    if (field.as) {
                        _f = _f + ' AS ' + utils.escapeAs(field.as);
                    } else {
                        _f = _f + ' AS ' + utils.escapeAs(field.col.replace(/\./g, '_'));
                    }
                    return _f;
                } else {
                    return undefined;
                }
            })
            sql = select_fields.filter(f => f.indexOf('password') < 0).join(',');
        }

        if (options.distinct === true) {
            sql = `DISTINCT ` + sql;
        } else if (options.distinct) {
            sql = `DISTINCT ${escapeIdentifier(options.distinct)}, ` + sql;
        } else if (options.distinct_on) {
            if (Array.isArray(options.distinct_on)){
                sql = `DISTINCT ON (${options.distinct_on.map(d => escapeIdentifier(d)).join(", ")}) ${this.tableName}.id,` + sql;
            }else{
                sql = `DISTINCT ON (${escapeIdentifier(options.distinct_on)}) ${this.tableName}.id,` + sql;
            }
        }

        return sql;
    }
    _create_join(joins, values){
        let sql = "";
        for (let join of joins) {
            let other = this.db.getModel(join.to);
            if (Array.isArray(join.on)){
                let other = this.db.getModel(join.to);
                let on = utils.evalPrefix(join.on, values); 
                sql += ` LEFT JOIN ${other.tableName} as ${join.as} ON ${on.text}`;
            }else{
                let _col = this.fields[join.by];
                if (!_col) {
                    //check if joining by another join
                    let table = join.by.split('.')[0];
                    if (joins.find(j => j.as == table)) {
                        _col = true;
                        join.bridged = true;
                    }
                }
                if (_col) {
                    let field = escapeIdentifier(join.column || 'id');
                    if (!join.as) {
                        join.as = join.by;
                    }
                    let by = escapeIdentifier(join.by);
                    sql += ` LEFT JOIN ${other.tableName} as ${join.as} ON ${join.bridged ? by : this.tableName + '.' + by} = ${join.as}.${field}`
                }
            }
        }
        return {
            text: sql,
            values
        }
    }
    _create_order_by(orderBy){
        let sql = "";
        if (orderBy == '' || orderBy === false) {
            //do not order by
        } else if (Array.isArray(orderBy)) {
            let _ordering = '';
            let can_use_direction = false;
            for (let o of orderBy) {
                if (utils.isOrderDirection(o)) {
                    if (!can_use_direction) {
                        continue;
                    }
                    _ordering += ' ' + o;
                    can_use_direction = false;
                } else {
                    _ordering += ', ' + escapeIdentifier(o);
                    can_use_direction = true;
                }
            }
            if (_ordering != '') {
                sql = ` ORDER BY ${_ordering.substring(2)}`;
            }
        } else if (orderBy) {
            /** Backward compatibility */
            let s = orderBy.split(' ');
            let d = (s[1] || 'ASC').toLowerCase() == 'asc' ? 'ASC' : 'DESC';
            sql = ` ORDER BY ${escapeIdentifier(s[0])} ${d}`;
        } else {
            if (this.fields.id) {
                sql = ` ORDER BY ${this.tableName}.id DESC`;
            }
        }
        return sql;
    }

    /**
     * 
     * @param {*} domains 
     * @param {*} options 
     * @param {*} extra for internal server call.
     * @returns 
     */
    async _search(domains, options, extra) {
        let field = this.tableName + '.*';
        options = options || {};
        if (options.order_by !== undefined) {
            options.orderBy = options.order_by;
        }
        extra = extra || {}
        if (extra.select) {
            field = extra.select;
        } else {
            field = this._create_select_fields(options);
        }
        //neu co truong tim kiem trung va model co dinh nghia danh sach cac truong de tim kiem
        if (options.q && this._query_search_fields) {
            for (let i = 0; i < this._query_search_fields.length - 1; i++) {
                domains.push("|");
            }
            for (let f of this._query_search_fields) {
                domains.push([f, 'ILIKE', options.q]);
            }
        }
        //make sure all field in domains has table name to avoid name ambigious
        for (let domain of domains) {
            if (Array.isArray(domain)) {
                if (domain[0].indexOf('.') < 0) {
                    domain[0] = this.tableName + '.' + domain[0];
                }
            }
        }
        let sql = utils.evalPrefix(domains);
        let where = sql.text;
        sql.text = `SELECT ${field} FROM ${this.tableName}`;
        if (options.includes) {
            for (let column of options.includes) {
                let _col = this.fields[column];
                if (_col && _col.relationship) {
                    let field = _col.relationship.field || 'id';
                    sql.text += ` LEFT JOIN ${_col.relationship.to} AS ${column} ON ${this.tableName}.${column} = ${column}.${field}`
                }
            }
        }
        if (options.joins) {
            let {text, values} = this._create_join(options.joins, sql.values);
            sql.text += text;
            sql.values = values;
        }
        sql.text += ` WHERE ${where}`;
        if (options.groupby) {
            if (Array.isArray(options.groupby)) {
                sql.text += ` GROUP BY ${options.groupby.map(c => escapeIdentifier(c)).join(',')}`;
            } else {
                sql.text += ` GROUP BY ${escapeIdentifier(options.groupby)}`;
            }
        }
        
        sql.text += this._create_order_by(options.orderBy);

        if (options.limit && options.limit > 0) {
            sql.text += ` LIMIT $${sql.values.length + 1}`;
            sql.values.push(options.limit);
        }
        if (options.offset && options.offset > 0) {
            sql.text += ` OFFSET $${sql.values.length + 1}`;
            sql.values.push(options.offset);
        }
        if (options.lock_update === true) {
            sql.text += ' FOR UPDATE';
        }
        if (options._no_log !== true) {
            this.log.debug(sql, "sql");
        }
        let pool = options._client || this.pool;
        let result = await pool.query(sql);
        return result.rows;
    }
    async search(domains, opts) {
        try {
            return this._search(domains, opts)
        } catch (e) {
            //throw error here for easy track
            throw e;
        }
    }
    async count(domains, options) {
        options = options || {};
        options.orderBy = false;
        delete options.limit;
        delete options.offset;
        delete options.lock_update;

        let over = '';
        if (options.groupby) {
            over = ' OVER()';
            options.limit = 1;
        }

        let s = `COUNT(*)${over} AS total`;
        if (options.distinct === true) {
            s = `COUNT(DISTINCT id)${over} AS total`;
        } else if (options.distinct) {
            s = `COUNT(DISTINCT ${escapeIdentifier(options.distinct)})${over} AS total`;
        } else if (options.distinct_on) {
            if (Array.isArray(options.distinct_on)){
                /**
                 * Không thể count distinct theo nhiêu trường được, buộc phải lấy 1 trường để count.
                 * Việc này là để hack trường hợp mặc dù distinct theo id, nhưng lại muốn order by
                 * theo các trường khác nữa. 
                 */
                s = `COUNT(DISTINCT ${escapeIdentifier(options.distinct_on[options.distinct_on.length - 1])})${over} AS total`;
            }else{
                s = `COUNT(DISTINCT ${escapeIdentifier(options.distinct_on)})${over} AS total`;
            }
        }
        //select field de tranh loi khi group by va co function
        if (options.fields && options.groupby){
            let fields = options.fields.filter(f => (Array.isArray(options.groupby) && options.groupby.includes(f.as)) || options.groupby == f.as);
            if (fields.length > 0){
                s += ', ' + this._create_select_fields({fields});
            }
        }
        const result = await this._search(domains, options, { select: s, _count: true });
        if (!result || !result.length) {
            return 0;
        }
        return parseInt(result[0].total);
    }
    beforeUpdate(args, model) {
        const _last_updated = new Date(args.updated_at);
        if (_last_updated && _last_updated < model.updated_at) {
            throw new Error("This record has been changed");
        }
    }

    validate(data, insert) {
        for (const column of this.columns) {
            if (column === 'updated_at' || column === 'created_at') continue;

            const field = this.fields[column];
            const label = field.label || column;
            let raw = data[column];
            if (typeof raw === 'string') {
                data[column] = raw = raw.trim();
            }
            if (insert) {
                if (field.required && !field.computed && (raw === undefined || raw === "" || raw === null)){
                    throw new Error(`Trường "${label}" là bắt buộc`);
                }
            }else{
                if (field.required && raw === ""){
                    throw new Error(`Trường "${label}" là bắt buộc`);
                }
            }
            
            if (raw === undefined || raw === null) {
                delete data[column];
                continue;
            }
            switch (field.datatype) {
                case DATATYPES.BIG_SERIAL:
                case DATATYPES.SERIAL: continue; break;
                case DATATYPES.SMALLINT:
                case DATATYPES.INTEGER:
                    if (data[column] === "") {
                        if (field.required) {
                            delete data[column];
                        } else {
                            data[column] = null;
                        }
                        continue;
                    }
                    data[column] = parseInt(data[column]); break;
                case DATATYPES.FLOAT12:
                case DATATYPES.FLOAT:
                    if (data[column] === "") {
                        if (field.required) {
                            delete data[column];
                        } else {
                            data[column] = null;
                        }
                        continue;
                    }
                    data[column] = parseFloat(data[column]); break;
                case DATATYPES.DATE:
                case DATATYPES.TIMESTAMPTZ:
                    if (data[column] && !moment(data[column]).isValid()) {
                        throw new Error(`"${label}" không đúng định dạng`);
                    }
                    if (!data[column]) {
                        delete data[column];
                    }
                    break;
                case DATATYPES.BOOLEAN:
                    if (typeof data[column] === 'string') {
                        data[column] = data[column] === 'true'; break;
                    }
                    break;
            }
            if (typeof data[column] === 'number' && Number.isNaN(data[column])) {
                throw new Error(`"${label}" ${data[column]} không phải là số.`);
            }
            if (field.pk && (raw === undefined || raw === "" || raw === null)) {
                throw new Error(`"${label}" là bắt buộc.`);
            }
        }
    }

    async _upsert(args, options = {}) {
        let self = this;
        delete args.created_at;
        delete args.updated_at;
        let sql = {
            text: "", values: []
        }
        //validate like it is an update.
        this.validate(args, false);

        function to_value(id) {
            let field = self.fields[id];
            let val = args[id];
            if ((field.datatype == DATATYPES.JSON || field.datatype == DATATYPES.JSONB) && typeof val == 'object') {
                return JSON.stringify(val)
            }
            return val;
        }

        //insert sql
        args.created_at = new Date();
        args.updated_at = args.created_at;
        let fields = Object.keys(args).filter(f => self.columns.includes(f));
        sql.values = fields.map(to_value);
        let params = fields.map((f, i) => '$' + (i + 1));

        //khong update id va created_at
        let update_columns = options.update_columns || fields.filter(f => f != 'id' && f != 'created_at');

        let update_set = update_columns.map(f => `${f}=$${fields.indexOf(f) + 1}`);
        let update_sql = `UPDATE SET ${update_set}`;
        if (update_columns.length <= 0) {
            update_sql = 'NOTHING';
        }

        //TODO: build primary key list
        let pkey = this.primaryKeys.join(',')
        sql.text = `INSERT INTO ${this.tableName} (${fields.join(',')}) VALUES (${params.join(',')}) ON CONFLICT (${pkey}) DO ${update_sql}`;

        let returning = pkey;
        if (options.return !== undefined) {
            returning = options.return;
        }
        if (options.return !== false) {
            sql.text += ' RETURNING (xmax = 0) as inserted,' + returning;
        }
        let result;
        //trace id? how?
        this.log.debug(sql, "sql");

        if (options._client) {
            result = await options._client.query(sql);
        } else {
            result = await this.pool.query(sql);
        }
        if (result.rowCount == 0) {
            return false;
        }
        //at this point, we successfully upsert
        let first_row = result.rows[0] || {};
        return {
            id: first_row.id,
            meta: {
                row_count: result.rowCount,
                is_update: !first_row.inserted,
                changed: ['*']
            }
        }
    }

    async _write(args, options, extra={}) {
        this.emit('beforeWrite', args);
        const self = this;
        options = options || {};
        delete args.created_at;
        delete args.updated_at;
        const sql = {
            text: "", values: []
        }
        let _update = false;
        if (args._insert === true) {
            //this is an insert action, do not check id field even it is provided
        } else if (this.fields.id && this.fields.id.datatype != "serial" && this.fields.id.datatype != "bigserial") {
            //id is not auto generate. need to decice whether to update
            //or insert based on whether it exists in db
            if (!args.id) {
                throw new Error(`"${this.fields.id.label || "id"}" không thể bỏ trống.`);
            }
            const record = await this.pool.query({
                text: `SELECT id FROM ${this.tableName} WHERE id=$1`,
                values: [args.id]
            });
            if (record.rowCount > 0) {
                _update = true;
            }
        } else {
            _update = args._update || !!args.id;
        }

        if (options.write_only === true && _update) {
            args.meta = { row_count: 0 };
            return args;
        }

        this.validate(args, !_update);

        let changed_fields = [];
        if (_update) {
            //update current record
            let _domains = [];
            for (let pk of this.primaryKeys) {
                if (!args[pk]) {
                    throw new Error("Missing primary key value: " + pk);
                }
                _domains.push([this.tableName + "." + pk, '=', args[pk]])
            }
            if (_domains.length == 0) throw new Error("Missing primary key value");
            let fields = Object.keys(args).filter(f => !self.primaryKeys.includes(f) && self.columns.includes(f));
            sql.values = fields.map(f => args[f]);
            //check if someone else modified the record
            if (this.fields.id) { //this.fields.updated_at
                let dbrecord = await this._search(_domains, { _client: options._client });
                if (dbrecord.length != 1){
                    throw new Error("Invalid update criterial");
                }
                dbrecord = dbrecord[0];
                //should await?
                await this.beforeUpdate(args, dbrecord, options);
                let updated_fields = [];
                for (let field of fields) {
                    if (dbrecord[field] != args[field]) {
                        if ((this.fields[field].datatype == DATATYPES.TIMESTAMPTZ
                            || this.fields[field].datatype == DATATYPES.DATE) &&
                            moment(dbrecord[field]).isSame(moment(args[field]))) {
                            continue;
                        }
                        updated_fields.push(field);
                    }
                }
                if (updated_fields.length > 0) {
                    fields = updated_fields;
                    changed_fields = updated_fields.slice();
                } else {
                    dbrecord.meta = { row_count: 0 };
                    return dbrecord;
                }
            }
            fields.push('updated_at');
            args.updated_at = new Date();
            sql.values = fields.map(f => args[f]);
            let params = fields.map((f, i) => `${f}=$${i + 1}`);
            sql.text = `UPDATE ${this.tableName} SET ${params.join(',')} WHERE `;
            if (options.domains) {
                _domains = _domains.concat(options.domains);
            }
            let _where = utils.evalPrefix(_domains, sql.values);
            sql.text += _where.text;
            sql.values = _where.values;
        } else {
            args.created_at = new Date();
            args.updated_at = args.created_at;
            let fields = Object.keys(args).filter(f => self.columns.includes(f));
            if (args._insert !== true && this.fields.id && this.fields.id.datatype == "serial") {
                fields = fields.filter(f => f != 'id');
            }
            sql.values = fields.map(f => args[f]);
            let params = fields.map((f, i) => '$' + (i + 1));
            sql.text = `INSERT INTO ${this.tableName} (${fields.join(',')}) VALUES (${params.join(',')})`;
        }
        let returning = 'id';
        if (!this.fields.id) {
            returning = false;
        }
        if (options) {
            if (options.return !== undefined) {
                returning = options.return;
            }
        }
        if (returning) {
            sql.text += ' RETURNING ' + returning;
        }
        let result;
        if (options._no_log !== true) {
            this.log.debug(sql, "sql");
        }

        let r = {};

        if (options._client) {
            let that = this;
            if (options._client.getMaxListeners() < 100) {
                options._client.setMaxListeners(100);
            }
            options._client.once('committed', function () {
                that._publish_change(r, args);
            })
            result = await options._client.query(sql);
        } else {
            result = await this.pool.query(sql);
        }
        if (result.rowCount == 0) {
            return false;
        }
        //at this point, we successfully update or create model.
        r = {
            id: returning ? result.rows[0][returning] : false,
            meta: {
                row_count: result.rowCount,
                is_update: _update,
                changed: changed_fields,
                user: this.user ? this.user.username : '',
            }
        }
        if (!options._client) {
            this._publish_change(r, args);
        }
        this.emit('write', r);
        if (extra.no_db_log !== true){
            let message = r.meta.is_update ? 'cập nhật' : 'tạo mới';
            if (extra.db_log_message){
                message = extra.db_log_message
            }
            this.db.log(
                this.user ? this.user.username : 'nouser',
                message,
                this.name,
                args,
                r.id > 0 ? r.id : 0);
        }
        return r;
    }
    async write(args, options) {
        options = Object.assign({}, options, { _no_log: false });
        let result = await this._write(args, options);
        return result;
    }
    _publish_change(result, args) {
        if (result.meta && result.meta.row_count > 0) {
            result.model = this.name;
            result.event_id = crypto.randomUUID();
            this.db.publish('model:change', JSON.stringify(result))
        }
    }

    async remove(domains, options) {
        this.emit('beforeRemove', domains);
        let sql = utils.evalPrefix(domains);
        let _protected = '';
        if (this.PROTECT_ID_BELOW !== undefined) {
            _protected = `id > ${this.PROTECT_ID_BELOW} AND `;
        }
        sql.text = `DELETE FROM ${this.tableName} WHERE ${_protected} ${sql.text}`;
        this.log.debug({ sql }, `remove ${this.tableName}`);
        let result;
        if (options && options._client) {
            result = await options._client.query(sql);
        } else {
            result = await this.pool.query(sql);
        }
        if (result.rowCount > 0) {
            this.db.publish(`${this.name}:delete`, JSON.stringify({ count: result.rowCount }));
            this.db.log(
                this.user ? this.user.username : 'nouser',
                'xóa',
                this.name + '.delete',
                { domains, row_count: result.rowCount }, 0);
            this.emit('removed', domains);
        }
        return result;
    }
    async read(domains, options) {
        return this.search(domains, options)
    }
    async findById(id, options) {
        let records = await this.search([[this.tableName + '.id', '=', id]], options);
        if (records.length != 1) {
            throw new Error(`Cannot find ${this.name} with id ${id}`);
        }
        return records[0];
    }
    async findOne(domains, options) {
        let records = await this.search(domains, options);
        if (records.length != 1) {
            throw new Error(records.length > 1 ? "More than 1 record found" : `No ${this.name} found`);
        }
        return records[0];
    }
    async first(domains, options) {
        let records = await this.search(domains, options);
        return records[0];
    }
    _read_for_print(domains, options) {
        return this.read(domains, options);
    }

    _import(args, opts) {
        return this._write(args, opts);
    }
    _user_can(action) {
        return this.db.app.auth.user_can(this.user, action);
    }
    on_registered(db) { }
}

module.exports = {
    Model,
    DATATYPES
}