/**
 * Gộp khách hàng trùng (de-duplicate).
 *
 * Bản chất: chuyển MỌI bản ghi đang trỏ tới KH nguồn (from) sang KH đích (to), rồi tắt cờ
 * active của KH nguồn. KHÔNG xoá KH nguồn — id của nó còn nằm rải rác trong report/MV, log,
 * file xuất cũ; xoá đi là mất dấu vết gộp.
 *
 * Danh sách bảng cần remap KHÔNG hardcode mà đọc từ catalog Postgres (pg_constraint): mọi
 * FK trỏ tới wh_customer(id). Hardcode thì mỗi lần thêm bảng mới là lại sót — chính script
 * scripts/fix.js đời đầu chỉ xử lý 4 bảng trong khi thực tế có hơn 20 FK.
 *
 * Bảng phái sinh (báo cáo, materialized view, btd_*) không có FK nên không nằm trong danh
 * sách — đúng ý đồ: chúng do ETL dựng lại, vá tay ở đây là che lỗi tại nguồn.
 *
 * Xử lý trùng khoá: bảng có UNIQUE chứa cột FK (vd sale_customer_group_member(customer,
 * customer_group), rt_customer_ext(customer)) thì remap thẳng sẽ vi phạm ràng buộc. Với các
 * bảng này, dòng của KH nguồn nào đụng dòng đã có của KH đích sẽ bị XOÁ trước, phần còn lại
 * mới remap — KH đích thắng.
 *
 * Chặn an toàn: nếu bảng bị xoá dòng lại đang được bảng khác tham chiếu (vd loyalty_member
 * có loyalty_point_transaction/redemption trỏ vào, ON DELETE CASCADE), xoá là cuốn theo cả
 * dữ liệu con (mất điểm thưởng). Trường hợp đó KHÔNG tự xử lý — báo blocker để người vận
 * hành gộp tay trước.
 */

const CUSTOMER_TABLE = 'wh_customer';

/** Trần số cặp cho 1 lần chạy — preview tốn 1 query/cặp, chạy tốn 1 transaction/cặp. */
const MAX_PAIRS = 200;

function quote_ident(name) {
    if (typeof name !== 'string' || !/^[A-Za-z0-9_]+$/.test(name)) {
        // Tên lấy từ catalog nên không bao giờ rơi vào đây; chặn để SQL build bên dưới
        // không có đường nhận chuỗi lạ.
        throw new Error(`Tên định danh không hợp lệ: ${name}`);
    }
    return `"${name}"`;
}

function quote_literal(value) {
    return `'${String(value).replace(/'/g, "''")}'`;
}

/** Mọi FK 1 cột trỏ tới wh_customer(id) trong schema public. */
const SQL_REFERENCES = `
    SELECT src.relname AS table_name, att.attname AS column_name
    FROM pg_constraint con
    JOIN pg_class src ON src.oid = con.conrelid
    JOIN pg_class tgt ON tgt.oid = con.confrelid
    JOIN pg_namespace ns ON ns.oid = src.relnamespace
    JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k.attnum
    WHERE con.contype = 'f'
      AND ns.nspname = 'public'
      AND src.relkind = 'r'
      AND tgt.relname = $1
      AND tgt.relnamespace = 'public'::regnamespace
      AND array_length(con.conkey, 1) = 1
    ORDER BY src.relname, att.attname`;

/**
 * UNIQUE index của các bảng liên quan. Bỏ index partial (indpred) và index trên biểu thức
 * (indexprs) — không suy ra được điều kiện trùng bằng so sánh cột thuần nên không tự xử lý.
 * attname ép text vì node-pg không parse mảng kiểu `name[]`.
 */
const SQL_UNIQUE_KEYS = `
    SELECT t.relname AS table_name, array_agg(a.attname::text ORDER BY k.ord) AS columns
    FROM pg_index ix
    JOIN pg_class t ON t.oid = ix.indrelid
    JOIN pg_namespace ns ON ns.oid = t.relnamespace
    JOIN LATERAL unnest(ix.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord) ON true
    JOIN pg_attribute a ON a.attrelid = ix.indrelid AND a.attnum = k.attnum
    WHERE ix.indisunique
      AND ix.indpred IS NULL
      AND ix.indexprs IS NULL
      AND k.ord <= ix.indnkeyatts
      AND ns.nspname = 'public'
      AND t.relname = ANY($1)
    GROUP BY t.relname, ix.indexrelid`;

/** Bảng nào đang bị bảng KHÁC tham chiếu → xoá dòng ở đó là có rủi ro cuốn theo dữ liệu con. */
const SQL_DEPENDENTS = `
    SELECT DISTINCT tgt.relname AS table_name
    FROM pg_constraint con
    JOIN pg_class tgt ON tgt.oid = con.confrelid
    JOIN pg_namespace ns ON ns.oid = tgt.relnamespace
    WHERE con.contype = 'f'
      AND ns.nspname = 'public'
      AND tgt.relname = ANY($1)
      AND con.conrelid <> con.confrelid`;

/**
 * Dựng kế hoạch gộp từ dữ liệu catalog (hàm thuần — test được không cần DB).
 *
 * @param {{table_name: string, column_name: string}[]} references
 * @param {{table_name: string, columns: string[]}[]} unique_keys
 * @param {string[]} dependent_tables
 * @returns {{table: string, column: string, conflict_keys: string[][], has_dependents: boolean}[]}
 */
function build_plan(references, unique_keys, dependent_tables) {
    const dependents = new Set(dependent_tables || []);
    return (references || []).map(ref => {
        const table = ref.table_name, column = ref.column_name;
        // Chỉ UNIQUE có chứa cột FK mới sinh đụng độ khi remap. Phần còn lại của khoá là
        // các cột phải trùng nhau thì 2 dòng mới coi là một.
        const conflict_keys = (unique_keys || [])
            .filter(k => k.table_name === table && k.columns.includes(column))
            .map(k => k.columns.filter(c => c !== column));
        return {
            table,
            column,
            conflict_keys,
            // Chỉ bảng có khả năng bị xoá dòng mới cần quan tâm tới dữ liệu con.
            has_dependents: conflict_keys.length > 0 && dependents.has(table),
        };
    });
}

/** Điều kiện "dòng s của KH nguồn đụng một dòng đã có của KH đích". $1 = from, $2 = to. */
function conflict_expression(ref) {
    if (!ref.conflict_keys.length) {
        return 'false';
    }
    return ref.conflict_keys.map(cols => {
        const conds = [`d.${quote_ident(ref.column)} = $2`].concat(
            // IS NOT DISTINCT FROM: cột khoá cho phép NULL thì 2 NULL vẫn là trùng nhau,
            // đúng cách Postgres đánh giá UNIQUE trên NULLS NOT DISTINCT... (xem chú thích
            // dưới) — an toàn hơn `=` vì `=` bỏ sót dòng NULL và để UPDATE vỡ ràng buộc.
            cols.map(c => `d.${quote_ident(c)} IS NOT DISTINCT FROM s.${quote_ident(c)}`)
        );
        return `EXISTS (SELECT 1 FROM ${quote_ident(ref.table)} d WHERE ${conds.join(' AND ')})`;
    }).join(' OR ');
}

/** 1 nhánh UNION ALL đếm số dòng sẽ remap / sẽ xoá của 1 bảng. $1 = from, $2 = to. */
function count_branch_sql(ref) {
    return `SELECT ${quote_literal(ref.table)}::text AS table_name,
                   ${quote_literal(ref.column)}::text AS column_name,
                   count(*)::int AS remap,
                   count(*) FILTER (WHERE ${conflict_expression(ref)})::int AS removed
            FROM ${quote_ident(ref.table)} s
            WHERE s.${quote_ident(ref.column)} = $1`;
}

function count_sql(plan) {
    return plan.map(count_branch_sql).join('\nUNION ALL\n');
}

function delete_conflicts_sql(ref, cols) {
    const conds = [`d.${quote_ident(ref.column)} = $2`].concat(
        cols.map(c => `d.${quote_ident(c)} IS NOT DISTINCT FROM s.${quote_ident(c)}`)
    );
    return `DELETE FROM ${quote_ident(ref.table)} s
            WHERE s.${quote_ident(ref.column)} = $1
              AND EXISTS (SELECT 1 FROM ${quote_ident(ref.table)} d WHERE ${conds.join(' AND ')})`;
}

function remap_sql(ref) {
    return `UPDATE ${quote_ident(ref.table)}
            SET ${quote_ident(ref.column)} = $2
            WHERE ${quote_ident(ref.column)} = $1`;
}

/** Đọc catalog 1 lần rồi dựng plan dùng chung cho cả lô. */
async function load_plan(pool) {
    const refs = await pool.query(SQL_REFERENCES, [CUSTOMER_TABLE]);
    const tables = [...new Set(refs.rows.map(r => r.table_name))];
    if (!tables.length) {
        return [];
    }
    const keys = await pool.query(SQL_UNIQUE_KEYS, [tables]);
    const deps = await pool.query(SQL_DEPENDENTS, [tables]);
    return build_plan(refs.rows, keys.rows, deps.rows.map(r => r.table_name));
}

/**
 * Chuẩn hoá danh sách cặp do người dùng nhập (hàm thuần).
 * Nhận id dạng số; mọi thứ khác bị loại kèm lý do để hiện ở màn xem trước.
 */
function normalize_pairs(rows) {
    const pairs = [], errors = [];
    const seen_from = new Map();
    (rows || []).forEach((row, index) => {
        const line = index + 1;
        const raw_from = row == null ? null : row.from;
        const raw_to = row == null ? null : row.to;
        if (blank(raw_from) && blank(raw_to)) {
            return; // dòng trống — bỏ qua im lặng, file Excel hay thừa dòng cuối.
        }
        const from = to_id(raw_from), to = to_id(raw_to);
        if (from === null || to === null) {
            errors.push({ line, message: `Dòng ${line}: "from"/"to" phải là ID khách hàng (số nguyên dương)` });
            return;
        }
        if (from === to) {
            errors.push({ line, message: `Dòng ${line}: gộp KH #${from} vào chính nó` });
            return;
        }
        if (seen_from.has(from)) {
            errors.push({ line, message: `Dòng ${line}: KH #${from} đã khai ở dòng ${seen_from.get(from)}` });
            return;
        }
        seen_from.set(from, line);
        pairs.push({ line, from, to });
    });
    // Gộp dây chuyền (A→B, B→C) cho kết quả phụ thuộc thứ tự chạy → chặn, bắt khai lại
    // thành A→C, B→C cho tường minh.
    const targets = new Set(pairs.map(p => p.to));
    const kept = [];
    for (const pair of pairs) {
        if (targets.has(pair.from)) {
            errors.push({ line: pair.line, message: `Dòng ${pair.line}: KH #${pair.from} vừa là nguồn vừa là đích trong cùng lô` });
            continue;
        }
        if (seen_from.has(pair.to)) {
            errors.push({ line: pair.line, message: `Dòng ${pair.line}: KH đích #${pair.to} cũng đang bị gộp đi ở dòng ${seen_from.get(pair.to)}` });
            continue;
        }
        kept.push(pair);
    }
    return { pairs: kept, errors };
}

function blank(v) {
    return v === undefined || v === null || String(v).trim() === '';
}

function to_id(v) {
    if (blank(v)) return null;
    const s = String(v).trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number.parseInt(s, 10);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Tách text nhập tay thành các cặp. Mỗi dòng 1 cặp, phân tách bằng khoảng trắng, dấu phẩy,
 * chấm phẩy hoặc tab — để dán thẳng từ Excel/CSV được. Dòng bắt đầu bằng # là chú thích.
 * Dòng đầu là header (`from to`) thì bỏ qua.
 */
function parse_text(text) {
    const rows = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const parts = line.split(/[\s,;]+/).filter(p => p !== '');
        if (!parts.length) continue;
        if (/^from$/i.test(parts[0])) continue;
        rows.push({ from: parts[0], to: parts[1] });
    }
    return rows;
}

/**
 * Lấy các cột nhận diện của KH để người duyệt đối chiếu trước khi bấm chạy.
 * meta.merged_into dùng để phát hiện KH đã bị gộp trước đó.
 */
async function load_customers(pool, ids) {
    if (!ids.length) return new Map();
    const rs = await pool.query(
        `SELECT id, code, name, contact_number, tax_code, address_raw, active,
                meta -> 'merged_into' AS merged_into
         FROM ${quote_ident(CUSTOMER_TABLE)} WHERE id = ANY($1)`,
        [ids]
    );
    return new Map(rs.rows.map(r => [r.id, r]));
}

/** Đếm ảnh hưởng của 1 cặp trên mọi bảng trong plan. */
async function count_impact(pool, plan, from, to) {
    if (!plan.length) return [];
    const rs = await pool.query(count_sql(plan), [from, to]);
    return rs.rows.map(row => {
        const ref = plan.find(p => p.table === row.table_name && p.column === row.column_name);
        return {
            table: row.table_name,
            column: row.column_name,
            remap: row.remap - row.removed,
            removed: row.removed,
            blocked: !!(ref && ref.has_dependents && row.removed > 0),
        };
    }).filter(r => r.remap > 0 || r.removed > 0);
}

function check_pair(from_row, to_row, pair) {
    const errors = [];
    if (!from_row) errors.push(`Không tìm thấy KH nguồn #${pair.from}`);
    if (!to_row) errors.push(`Không tìm thấy KH đích #${pair.to}`);
    if (from_row && to_row) {
        if (to_row.active === false) {
            errors.push(`KH đích #${pair.to} đang ở trạng thái ngừng hoạt động`);
        }
        if (to_row.merged_into != null) {
            // Gộp vào một KH đã bị gộp đi = dữ liệu treo ở nhánh cụt.
            errors.push(`KH đích #${pair.to} đã được gộp vào KH #${to_row.merged_into} trước đó`);
        }
    }
    return errors;
}

/**
 * Xem trước: không ghi gì, trả về đúng những gì merge() sẽ làm.
 * @returns {{pairs: Array, errors: Array, plan_tables: number}}
 */
async function preview(pool, rows) {
    const { pairs, errors } = normalize_pairs(rows);
    if (pairs.length > MAX_PAIRS) {
        throw new Error(`Tối đa ${MAX_PAIRS} cặp mỗi lần, đang có ${pairs.length}`);
    }
    const plan = await load_plan(pool);
    const ids = [...new Set(pairs.flatMap(p => [p.from, p.to]))];
    const customers = await load_customers(pool, ids);
    const results = [];
    for (const pair of pairs) {
        const from_row = customers.get(pair.from) || null;
        const to_row = customers.get(pair.to) || null;
        const pair_errors = check_pair(from_row, to_row, pair);
        const tables = pair_errors.length ? [] : await count_impact(pool, plan, pair.from, pair.to);
        for (const t of tables) {
            if (t.blocked) {
                pair_errors.push(`Bảng ${t.table}: ${t.removed} dòng trùng khoá nhưng đang có dữ liệu con tham chiếu — cần xử lý tay trước`);
            }
        }
        results.push({
            line: pair.line,
            from: pair.from,
            to: pair.to,
            from_customer: from_row,
            to_customer: to_row,
            errors: pair_errors,
            tables,
            total_remap: tables.reduce((s, t) => s + t.remap, 0),
            total_removed: tables.reduce((s, t) => s + t.removed, 0),
        });
    }
    return { pairs: results, errors, plan_tables: plan.length };
}

/**
 * Thực hiện gộp. Mỗi cặp chạy trong 1 transaction riêng: 1 cặp hỏng không kéo đổ cả lô,
 * và cặp hỏng thì không để lại trạng thái nửa vời.
 *
 * @param {object} pool
 * @param {Array} rows dữ liệu thô {from, to}
 * @param {{username?: string}} opts
 * @returns {{success: Array, failed: Array, errors: Array}}
 */
async function merge(pool, rows, opts) {
    const options = opts || {};
    const { pairs, errors } = normalize_pairs(rows);
    if (pairs.length > MAX_PAIRS) {
        throw new Error(`Tối đa ${MAX_PAIRS} cặp mỗi lần, đang có ${pairs.length}`);
    }
    const plan = await load_plan(pool);
    const ids = [...new Set(pairs.flatMap(p => [p.from, p.to]))];
    const customers = await load_customers(pool, ids);
    const success = [], failed = [];

    for (const pair of pairs) {
        const from_row = customers.get(pair.from) || null;
        const to_row = customers.get(pair.to) || null;
        // Kiểm tra lại hệt như preview — preview chỉ là tư vấn, chốt chặn nằm ở đây.
        const pair_errors = check_pair(from_row, to_row, pair);
        if (pair_errors.length) {
            failed.push({ line: pair.line, from: pair.from, to: pair.to, message: pair_errors.join('; ') });
            continue;
        }
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const impact = [];
            for (const ref of plan) {
                let removed = 0;
                for (const cols of ref.conflict_keys) {
                    const rs = await client.query(delete_conflicts_sql(ref, cols), [pair.from, pair.to]);
                    removed += rs.rowCount;
                }
                if (removed > 0 && ref.has_dependents) {
                    throw new Error(`Bảng ${ref.table} có ${removed} dòng trùng khoá kèm dữ liệu con — cần xử lý tay trước`);
                }
                const rs = await client.query(remap_sql(ref), [pair.from, pair.to]);
                if (removed > 0 || rs.rowCount > 0) {
                    impact.push({ table: ref.table, column: ref.column, remap: rs.rowCount, removed });
                }
            }
            // Giữ dấu vết gộp trên chính KH nguồn: về sau tra "KH này đi đâu" không phải mò log.
            await client.query(
                `UPDATE ${quote_ident(CUSTOMER_TABLE)}
                 SET active = false,
                     updated_at = now(),
                     meta = coalesce(meta, '{}'::jsonb) || jsonb_build_object(
                        'merged_into', $2::int,
                        'merged_at', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SSOF'),
                        'merged_by', $3::text)
                 WHERE id = $1`,
                [pair.from, pair.to, options.username || 'unknown']
            );
            await client.query('COMMIT');
            success.push({
                line: pair.line,
                from: pair.from,
                to: pair.to,
                tables: impact,
                total_remap: impact.reduce((s, t) => s + t.remap, 0),
                total_removed: impact.reduce((s, t) => s + t.removed, 0),
            });
        } catch (e) {
            await client.query('ROLLBACK').catch(() => { /* connection hỏng thì ROLLBACK cũng vô nghĩa */ });
            failed.push({ line: pair.line, from: pair.from, to: pair.to, message: e.message });
        } finally {
            client.release();
        }
    }
    return { success, failed, errors };
}

module.exports = {
    CUSTOMER_TABLE,
    MAX_PAIRS,
    quote_ident,
    build_plan,
    conflict_expression,
    count_branch_sql,
    count_sql,
    delete_conflicts_sql,
    remap_sql,
    normalize_pairs,
    parse_text,
    load_plan,
    preview,
    merge,
};
