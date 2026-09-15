const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtSalemanAddress = require('../models/bt.saleman.address');
const BtMemberAddress = require('../models/bt.member.address');

/**
 * bt.saleman.address — sổ địa chỉ giao của KH nhìn từ App CVKD.
 *
 * Trọng tâm: CÁCH LY. Client truyền `customer` (khác kênh member tự suy từ tài khoản) nên mọi
 * method phải chặn KH ngoài phạm vi sale trước khi chạm dữ liệu. Test bằng fake db in-memory.
 */

// ---- Fake db ----------------------------------------------------------------

function matchRow(row, domain) {
    return (domain || []).every((d) => {
        if (!Array.isArray(d)) return true; // bỏ qua toán tử chuỗi ('|', '!')
        const [field, op, val] = d;
        const v = row[field.includes('.') ? field.split('.').pop() : field];
        if (op === '=') return Number(v) === Number(val) || v === val;
        if (op === 'IN') return Array.isArray(val) && val.map(Number).includes(Number(v));
        return true;
    });
}

/**
 * @param fx.scope  danh sách id KH mà sale được phép thấy (bt.saleman.customers trả về)
 * @param fx.links  các bản ghi bt_member_address có sẵn
 */
function makeDb(fx) {
    const captured = { writes: [], cleared: [], warns: [] };
    const links = (fx.links || []).map((l) => ({ ...l }));
    let nextId = links.reduce((m, l) => Math.max(m, l.id), 0) + 1;

    const addresses = {
        12: { id: 12, line1: 'Số 1 Trần Duy Hưng', ward: 'P. Trung Hòa', ward_id: 900, province: 'Hà Nội', province_id: 1, display_text: 'Số 1 Trần Duy Hưng, P. Trung Hòa, Hà Nội' },
        13: { id: 13, line1: 'Kho 2, ngõ 5', ward: 'P. Mai Dịch', ward_id: 901, province: 'Hà Nội', province_id: 1, display_text: 'Kho 2, ngõ 5, P. Mai Dịch, Hà Nội' },
        14: { id: 14, line1: 'Điểm giao mới', ward: 'P. Dịch Vọng', ward_id: 902, province: 'Hà Nội', province_id: 1, display_text: 'Điểm giao mới, P. Dịch Vọng, Hà Nội' },
    };

    const base = {
        // KH 5 có địa chỉ gốc (res_address 12); fx.customerAddress đổi được để
        // test KH chưa có địa chỉ / địa chỉ đã nằm trong sổ.
        'wh.customer': {
            findById: async (id) => ({
                id,
                name: 'KH ' + id,
                address: fx.customerAddress === undefined ? 12 : fx.customerAddress,
            }),
        },
        'bt.saleman': {
            // Phạm vi KH của sale — nguồn sự thật dùng cho guard.
            customers: async (domains) => {
                captured.scopeDomains = domains;
                const wanted = (domains || []).find((d) => Array.isArray(d) && d[0] === 'wh_customer.id');
                const id = wanted ? Number(wanted[2]) : null;
                return (fx.scope || []).includes(id) ? [{ id, name: 'KH ' + id }] : [];
            },
        },
        'res.address': {
            search: async (domain) => Object.values(addresses).filter((a) => matchRow(a, domain)),
            findById: async (id) => addresses[id] || null,
            find_or_create: async ({ ward_id, line1 }) => {
                const hit = Object.values(addresses).find((a) => a.ward_id === ward_id && a.line1 === line1);
                if (hit) return hit;
                const a = { id: 14, ward_id, line1, ward: 'P. Dịch Vọng', province: 'Hà Nội', province_id: 1, display_text: `${line1}, P. Dịch Vọng, Hà Nội` };
                addresses[14] = a;
                return a;
            },
            format_display_text: (r) => [r.line1, r.ward, r.province].filter(Boolean).join(', '),
        },
    };

    const db = {
        pool: {
            query: async (sql, params) => {
                if (/UPDATE bt_member_address SET is_default = false/.test(sql)) {
                    captured.cleared.push(params);
                    for (const l of links) {
                        if (Number(l.customer_id) === Number(params[0]) && Number(l.id) !== Number(params[1])) l.is_default = false;
                    }
                }
                return { rows: [] };
            },
        },
        app: {
            getContext: () => null,
            logger: {
                info() {}, debug() {}, error() {},
                warn(...a) { captured.warns.push(a); },
            },
        },
        getModel: (n, context) => {
            if (n === 'bt.member.address') {
                const m = new BtMemberAddress(db);
                m.context = context || { user: { id: 7 } };
                return m;
            }
            const m = base[n];
            if (!m) throw new Error('test mock thiếu model ' + n);
            if (!m.columns) m.columns = [];
            if (!m.tableName) m.tableName = n.replace(/\./g, '_');
            return context ? Object.assign(Object.create(m), { context }) : m;
        },
    };
    db._captured = captured;
    db._links = links;

    // bt_member_address dùng model THẬT nên phải giả lập lớp truy vấn của nó.
    BtMemberAddress.prototype.search = async function (domain, opts) {
        let rows = links.filter((l) => matchRow(l, domain));
        if (opts && /is_default DESC/.test(opts.orderBy || '')) {
            rows = rows.slice().sort((a, b) => (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0) || b.id - a.id);
        }
        return rows;
    };
    BtMemberAddress.prototype.write = async function (data) {
        const row = { id: nextId++, ...data };
        links.push(row);
        captured.writes.push(data);
        return row;
    };
    return db;
}

function makeModel(fx) {
    const db = makeDb(fx);
    const m = new BtSalemanAddress(db);
    m.context = { user: { id: 7, username: 'sale7' } };
    return { m, db };
}

const LINKS = [
    { id: 1, customer_id: 5, address_id: 12, label: 'Cửa hàng', contact_name: 'Anh Ba', contact_number: '0901', is_default: false },
    { id: 2, customer_id: 5, address_id: 13, label: 'Kho', contact_name: '', contact_number: '', is_default: true },
    { id: 9, customer_id: 99, address_id: 12, label: 'KH khác', contact_name: '', contact_number: '', is_default: true },
];

// ---- Cách ly (chặn cứng) ----------------------------------------------------

describe('bt.saleman.address · cách ly theo phạm vi KH', () => {
    it('list KH ngoài phạm vi → ném lỗi, KHÔNG trả dữ liệu', async () => {
        const { m } = makeModel({ scope: [5], links: LINKS });
        await assert.rejects(() => m.list({ customer: 99 }), /không thuộc phạm vi/i);
    });

    it('create cho KH ngoài phạm vi → ném lỗi, KHÔNG ghi bản ghi nào', async () => {
        const { m, db } = makeModel({ scope: [5], links: LINKS });
        await assert.rejects(
            () => m.create({ customer: 99, ward_id: 902, line1: 'Điểm giao mới' }),
            /không thuộc phạm vi/i,
        );
        assert.equal(db._captured.writes.length, 0);
    });

    it('thiếu customer → ném lỗi (không mặc định về KH nào)', async () => {
        const { m } = makeModel({ scope: [5], links: LINKS });
        await assert.rejects(() => m.list({}), /Thiếu khách hàng/i);
        await assert.rejects(() => m.list(), /Thiếu khách hàng/i);
    });

    it('guard hỏi ĐÚNG id KH được yêu cầu', async () => {
        const { m, db } = makeModel({ scope: [5], links: LINKS });
        await m.list({ customer: 5 });
        assert.deepEqual(db._captured.scopeDomains[0], ['wh_customer.id', '=', 5]);
    });
});

// ---- list -------------------------------------------------------------------

describe('bt.saleman.address · list', () => {
    it('chỉ trả địa chỉ của KH được hỏi, mặc định lên đầu', async () => {
        const { m } = makeModel({ scope: [5], links: LINKS });
        const rows = await m.list({ customer: 5 });
        assert.equal(rows.length, 2);
        assert.deepEqual(rows.map((r) => r.id), [2, 1]); // is_default DESC, id DESC
        assert.equal(rows[0].is_default, true);
        // KHÔNG lẫn địa chỉ của KH 99
        assert.ok(rows.every((r) => r.id !== 9));
    });

    it('trả address_id (res_address.id) tách bạch với id bản ghi liên kết', async () => {
        const { m } = makeModel({ scope: [5], links: LINKS });
        const rows = await m.list({ customer: 5 });
        const kho = rows.find((r) => r.label === 'Kho');
        assert.equal(kho.id, 2);
        assert.equal(kho.address_id, 13); // giá trị dùng cho order.address
        assert.equal(kho.display_text, 'Kho 2, ngõ 5, P. Mai Dịch, Hà Nội');
    });

    it('KH chưa có địa chỉ nào (sổ rỗng + không có địa chỉ gốc) → mảng rỗng', async () => {
        const { m } = makeModel({ scope: [5, 6], links: LINKS, customerAddress: null });
        assert.deepEqual(await m.list({ customer: 6 }), []);
    });
});

// ---- Địa chỉ gắn với KH (wh_customer.address) --------------------------------

describe('bt.saleman.address · ghim địa chỉ gắn với KH', () => {
    it('ghim LÊN ĐẦU, đánh dấu is_customer_address, không có người nhận riêng', async () => {
        // KH 5 có địa chỉ gốc res_address 12, sổ chỉ có địa chỉ 13.
        const { m } = makeModel({
            scope: [5],
            links: [LINKS[1]], // chỉ "Kho" (address_id 13)
        });
        const rows = await m.list({ customer: 5 });

        assert.equal(rows.length, 2);
        assert.equal(rows[0].is_customer_address, true);
        assert.equal(rows[0].address_id, 12);
        assert.equal(rows[0].id, 0, 'không có bản ghi liên kết trong sổ');
        assert.equal(rows[0].display_text, 'Số 1 Trần Duy Hưng, P. Trung Hòa, Hà Nội');
        // Bỏ trống người nhận → lúc tạo đơn BE fallback tên/SĐT của khách hàng.
        assert.equal(rows[0].contact_name, '');
        assert.equal(rows[0].contact_number, '');
        assert.equal(rows[0].is_default, false, 'cờ mặc định là của SỔ');
        // Địa chỉ trong sổ vẫn nguyên, xếp sau.
        assert.equal(rows[1].address_id, 13);
    });

    it('sổ RỖNG → vẫn có 1 dòng là địa chỉ gốc (màn chọn không trống)', async () => {
        const { m } = makeModel({ scope: [5], links: [] });
        const rows = await m.list({ customer: 5 });
        assert.equal(rows.length, 1);
        assert.equal(rows[0].is_customer_address, true);
        assert.equal(rows[0].address_id, 12);
    });

    it('địa chỉ gốc ĐÃ nằm trong sổ → không hiện hai dòng trùng nhau', async () => {
        // LINKS[0] là address_id 12 — trùng địa chỉ gốc của KH 5.
        const { m } = makeModel({ scope: [5], links: [LINKS[0]] });
        const rows = await m.list({ customer: 5 });
        assert.equal(rows.length, 1);
        // Giữ bản trong sổ (giàu thông tin hơn: nhãn + người nhận riêng).
        assert.equal(rows[0].address_id, 12);
        assert.equal(rows[0].label, 'Cửa hàng');
        assert.equal(rows[0].contact_name, 'Anh Ba');
        assert.notEqual(rows[0].is_customer_address, true);
    });

    it('KH chưa gắn địa chỉ / gắn bản ghi sentinel "Không có" → không ghim', async () => {
        for (const addr of [null, 0, 1]) {
            const { m } = makeModel({ scope: [5], links: [LINKS[1]], customerAddress: addr });
            const rows = await m.list({ customer: 5 });
            assert.equal(rows.length, 1, `address=${addr}`);
            assert.notEqual(rows[0].is_customer_address, true);
        }
    });

    it('tra địa chỉ gốc LỖI → vẫn trả sổ, ghi cảnh báo (không làm hỏng màn chọn)',
        async () => {
            const { m, db } = makeModel({ scope: [5], links: [LINKS[1]] });
            db.getModel = ((orig) => (n, ctx) => {
                if (n === 'wh.customer') throw new Error('DB lỗi');
                return orig(n, ctx);
            })(db.getModel);

            const rows = await m.list({ customer: 5 });
            assert.equal(rows.length, 1);
            assert.equal(rows[0].address_id, 13);
            assert.equal(db._captured.warns.length, 1);
        });
});

// ---- create -----------------------------------------------------------------

describe('bt.saleman.address · create', () => {
    it('thiếu ward_id / line1 → ném lỗi', async () => {
        const { m } = makeModel({ scope: [5], links: LINKS });
        await assert.rejects(() => m.create({ customer: 5, line1: 'abc' }), /phường\/xã/i);
        await assert.rejects(() => m.create({ customer: 5, ward_id: 902 }), /địa chỉ chi tiết/i);
    });

    it('tạo địa chỉ gắn ĐÚNG customer được yêu cầu', async () => {
        const { m, db } = makeModel({ scope: [5], links: LINKS });
        const row = await m.create({ customer: 5, ward_id: 902, line1: 'Điểm giao mới', contact_name: 'Chị Tư', contact_number: '0912' });
        assert.equal(db._captured.writes[0].customer_id, 5);
        assert.equal(row.address_id, 14);
        assert.equal(row.contact_name, 'Chị Tư');
    });

    it('is_default → bỏ cờ mặc định ở địa chỉ khác của CÙNG KH', async () => {
        const { m, db } = makeModel({ scope: [5], links: LINKS });
        const row = await m.create({ customer: 5, ward_id: 902, line1: 'Điểm giao mới', is_default: true });
        assert.equal(db._captured.cleared.length, 1);
        assert.deepEqual(db._captured.cleared[0], [5, row.id]);
        // địa chỉ cũ (id 2) hết mặc định; KH 99 KHÔNG bị đụng
        assert.equal(db._links.find((l) => l.id === 2).is_default, false);
        assert.equal(db._links.find((l) => l.id === 9).is_default, true);
    });
});
