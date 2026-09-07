const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { FREQ, isValidFreq, freqPerMonth, normalizeWeekdays, freqToWeeks } = require('../lib/freq');
const { decodePolyline } = require('../lib/polyline');
const { diffMinutes, computeWorkedMinutes, computeDurationMinutes } = require('../lib/time');
const { hasDuplicateCustomerInRoute } = require('../lib/validators');
const { DEFAULT_SETTINGS, buildRules, parseBool, parseJson, VISIT_STEP_CATALOG, normalizeVisitSteps, visitStepsFromRequired, requiredFromVisitSteps } = require('../lib/settings');
const { daysOf, projectRouteLines, ALL_DAYS, normalizeVisitWeekdays } = require('../lib/route_bridge');
const { toJsonObject, toJsonArray } = require('../lib/visit');

describe('save_step · chuẩn hoá JSONB (chống invalid input syntax for type json)', () => {
    it('toJsonObject: object giữ nguyên', () => {
        assert.deepEqual(toJsonObject({ note: 'x' }), { note: 'x' });
    });
    it('toJsonObject: chuỗi JSON-object → parse', () => {
        assert.deepEqual(toJsonObject('{"note":"x"}'), { note: 'x' });
    });
    it('toJsonObject: chuỗi thường / rỗng / null / số → {}', () => {
        assert.deepEqual(toJsonObject('checkin xong'), {});
        assert.deepEqual(toJsonObject(''), {});
        assert.deepEqual(toJsonObject(null), {});
        assert.deepEqual(toJsonObject(undefined), {});
        assert.deepEqual(toJsonObject(5), {});
        assert.deepEqual(toJsonObject('[1,2]'), {}); // array string không phải object
    });
    it('toJsonArray: array giữ nguyên', () => {
        assert.deepEqual(toJsonArray(['a', 'b']), ['a', 'b']);
    });
    it('toJsonArray: chuỗi JSON-array → parse', () => {
        assert.deepEqual(toJsonArray('["a","b"]'), ['a', 'b']);
    });
    it('toJsonArray: chuỗi thường → [chuỗi]; null/object → []', () => {
        assert.deepEqual(toJsonArray('rt/2026/06/a.jpg'), ['rt/2026/06/a.jpg']);
        assert.deepEqual(toJsonArray(''), []);
        assert.deepEqual(toJsonArray(null), []);
        assert.deepEqual(toJsonArray({ a: 1 }), []);
    });
});

describe('E-BE-2 · lib/freq', () => {
    it('FREQ map đúng số lần/tháng', () => {
        assert.deepEqual(FREQ, { F1: 1, F2: 2, F4: 4, F8: 8 });
        assert.equal(freqPerMonth('F4'), 4);
        assert.equal(freqPerMonth('F3'), 0);
    });
    it('isValidFreq nhận F1/F2/F4/F8, loại khác', () => {
        for (const f of ['F1', 'F2', 'F4', 'F8']) assert.ok(isValidFreq(f));
        for (const f of ['F3', 'f1', '', null, 'X']) assert.equal(isValidFreq(f), false);
    });
    it('normalizeWeekdays loại trùng, sắp xếp, chặn ngoài 0..8; CHẤP NHẬN 8=CN', () => {
        assert.deepEqual(normalizeWeekdays([4, 2, 2, 4]), [2, 4]);
        assert.deepEqual(normalizeWeekdays([8, 9, -1, 3]), [3, 8]); // 8=CN giữ lại; 9/-1 loại
        assert.deepEqual(normalizeWeekdays([2, 4, 8]), [2, 4, 8]);  // T2,T4,CN
        assert.deepEqual(normalizeWeekdays('x'), []);
    });
    it('weekday 0 = không giới hạn → [0]', () => {
        assert.deepEqual(normalizeWeekdays([0, 2, 4]), [0]);
    });
    it('freqToWeeks: F1→tuần1, F2→tuần1&3, F4/F8→cả 4, lạ→none', () => {
        assert.deepEqual(freqToWeeks('F1'), [true, false, false, false]);
        assert.deepEqual(freqToWeeks('F2'), [true, false, true, false]);
        assert.deepEqual(freqToWeeks('F4'), [true, true, true, true]);
        assert.deepEqual(freqToWeeks('F8'), [true, true, true, true]);
        assert.deepEqual(freqToWeeks('F3'), [false, false, false, false]);
        assert.deepEqual(freqToWeeks(''), [false, false, false, false]);
    });
});

describe('Guide 23 (bám đường) · lib/polyline.decodePolyline', () => {
    it('decode chuỗi mẫu Google → [lng,lat] đúng (precision 5)', () => {
        // Mẫu chuẩn Google: (38.5,-120.2),(40.7,-120.95),(43.252,-126.453)
        const coords = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
        assert.equal(coords.length, 3);
        assert.deepEqual(coords[0], [-120.2, 38.5]);   // [lng, lat]
        assert.deepEqual(coords[1], [-120.95, 40.7]);
        assert.deepEqual(coords[2], [-126.453, 43.252]);
    });
    it('rỗng/không hợp lệ → []', () => {
        assert.deepEqual(decodePolyline(''), []);
        assert.deepEqual(decodePolyline(null), []);
        assert.deepEqual(decodePolyline(123), []);
    });
});

describe('E-BE-2 · lib/time', () => {
    it('diffMinutes tính đúng', () => {
        assert.equal(diffMinutes('2026-06-01T08:00:00Z', '2026-06-01T16:00:00Z'), 480);
    });
    it('thiếu/không hợp lệ/âm → 0', () => {
        assert.equal(diffMinutes(null, '2026-06-01T16:00:00Z'), 0);
        assert.equal(diffMinutes('2026-06-01T16:00:00Z', '2026-06-01T08:00:00Z'), 0);
        assert.equal(diffMinutes('bad', 'worse'), 0);
    });
    it('worked & duration là cùng phép tính', () => {
        assert.equal(computeWorkedMinutes, diffMinutes);
        assert.equal(computeDurationMinutes, diffMinutes);
    });
});

describe('E-BE-2 · lib/validators', () => {
    it('phát hiện trùng customer trong tuyến', () => {
        const lines = [{ id: 1, customer: 115 }, { id: 2, customer: 116 }];
        assert.equal(hasDuplicateCustomerInRoute(lines, 115), true);
        assert.equal(hasDuplicateCustomerInRoute(lines, 117), false);
    });
    it('bỏ qua chính dòng đang sửa (excludeId)', () => {
        const lines = [{ id: 1, customer: 115 }];
        assert.equal(hasDuplicateCustomerInRoute(lines, 115, 1), false);
    });
});

describe('E-BE-2 · lib/settings', () => {
    it('có đủ 13 setting, id prefix route.', () => {
        assert.equal(DEFAULT_SETTINGS.length, 15); // 65A: + route.visit_steps · 64F: + route.visit_stale_hours
        for (const s of DEFAULT_SETTINGS) assert.match(s.id, /^route\./);
    });
    it('64F · buildRules phơi visit_stale_hours (mặc định 12h, số ≤0 → 0 = tắt auto-close)', () => {
        assert.equal(buildRules().visit_stale_hours, 12);
        assert.equal(buildRules({ 'route.visit_stale_hours': '6' }).visit_stale_hours, 6);
        assert.equal(buildRules({ 'route.visit_stale_hours': '0' }).visit_stale_hours, 0);
        assert.equal(buildRules({ 'route.visit_stale_hours': 'abc' }).visit_stale_hours, 12);
    });

    it('buildRules default khớp Contract §1.1', () => {
        const r = buildRules();
        assert.equal(r.checkin_radius_m, 100);
        assert.equal(r.allow_offline_order, true);
        assert.deepEqual(r.required_steps, ['checkin', 'checkout']);
        assert.equal(r.offroute_order_policy, 'deny');
        assert.equal(r.offroute_need_approval, true);
        // FIX-BE-2: rules sync (sync_bootstrap) phải phơi cờ ép camera + ảnh check-in cho App
        assert.equal(r.checkin_camera_only, true);
        assert.equal(r.checkin_photo_required, true);
        assert.equal(r.checkin_photo_max_age_sec, 180);
        // #12A: chế độ ép thời gian tối thiểu (mặc định 'warn')
        assert.equal(r.min_visit_enforce, 'warn');
        assert.equal(r.min_minutes_at_point, 3);
    });
    it('#12A · min_visit_enforce override + fallback warn khi rỗng', () => {
        assert.equal(buildRules({ 'route.min_visit_enforce': 'block' }).min_visit_enforce, 'block');
        assert.equal(buildRules({ 'route.min_visit_enforce': '' }).min_visit_enforce, 'warn');
    });
    it('buildRules override giá trị thô từ res.setting', () => {
        const r = buildRules({ 'route.checkin_radius_m': '150', 'route.allow_offline_order': 'false' });
        assert.equal(r.checkin_radius_m, 150);
        assert.equal(r.checkin_radius_unlimited, false);
        assert.equal(r.allow_offline_order, false);
    });
    it('bán kính không giới hạn khi để trống / 0 / âm (cờ unlimited + sentinel lớn)', () => {
        for (const raw of ['', '0', '-5']) {
            const r = buildRules({ 'route.checkin_radius_m': raw });
            assert.equal(r.checkin_radius_unlimited, true, `raw="${raw}" phải là không giới hạn`);
            assert.ok(r.checkin_radius_m >= 1000000000, `raw="${raw}" sentinel phải rất lớn`);
        }
        // Giá trị rác (không parse được số) → an toàn dùng mặc định 100m, KHÔNG tự tắt geofence.
        const bad = buildRules({ 'route.checkin_radius_m': 'abc' });
        assert.equal(bad.checkin_radius_unlimited, false);
        assert.equal(bad.checkin_radius_m, 100);
        // Mặc định (chưa cấu hình) vẫn là 100m có giới hạn.
        assert.equal(buildRules().checkin_radius_unlimited, false);
    });
    it('B1 · rules.display_photo_types mặc định đúng 4 loại (App đọc qua rawJson)', () => {
        const r = buildRules();
        assert.ok(Array.isArray(r.display_photo_types));
        assert.equal(r.display_photo_types.length, 4);
        assert.deepEqual(
            r.display_photo_types.map((t) => t.key),
            ['storefront', 'before_display', 'after_display', 'inventory_record']
        );
        assert.ok(r.display_photo_types.every((t) => t.required === true && typeof t.label === 'string'));
    });
    it('B1 · display_photo_types override từ raw setting (chuỗi JSON)', () => {
        const raw = { 'route.display_photo_types': JSON.stringify([{ key: 'x', label: 'X', required: false }]) };
        const r = buildRules(raw);
        // 2D: applies_to mặc định 'both' khi cấu hình cũ chưa có
        assert.deepEqual(r.display_photo_types, [{ key: 'x', label: 'X', required: false, applies_to: 'both' }]);
    });
    it('parseBool & parseJson chịu lỗi', () => {
        assert.equal(parseBool('true'), true);
        assert.equal(parseBool('0'), false);
        assert.deepEqual(parseJson('[1,2]', []), [1, 2]);
        assert.deepEqual(parseJson('not-json', ['fallback']), ['fallback']);
    });
});

describe('Bridge (b) · lib/route_bridge', () => {
    it('daysOf: trống/[0]/không-mảng → mọi ngày (2..8); có giá trị → đúng ngày', () => {
        assert.deepEqual(daysOf([]), ALL_DAYS);
        assert.deepEqual(daysOf([0]), ALL_DAYS);
        assert.deepEqual(daysOf(null), ALL_DAYS);   // dữ liệu hỏng {} → coi như mọi ngày
        assert.deepEqual(daysOf([4, 2, 2]), [2, 4]); // unique + sort, lọc 2..8
        assert.deepEqual(daysOf([9, 1, 3]), [3]);    // loại giá trị ngoài 2..8
    });

    it('projectRouteLines: CVKD × điểm bán × ngày → bt_saleman_route', () => {
        const rows = projectRouteLines(
            [{ customer: 5, weekdays: [2, 4], sequence: 1 }, { customer: 6, weekdays: [], sequence: 2, active: false }],
            [37],
            9
        );
        // KH 5: T2 + T4 = 2 dòng; KH 6 active=false → bỏ
        assert.equal(rows.length, 2);
        assert.ok(rows.every((r) => r.saleman_id === 37 && r.customer_id === 5 && r.external_id === 'route:9'));
        assert.deepEqual(rows.map((r) => r.day_of_week).sort(), [2, 4]);
    });

    it('projectRouteLines: weekdays trống → mọi ngày (7 dòng/CVKD/KH)', () => {
        const rows = projectRouteLines([{ customer: 5, weekdays: [], sequence: 1 }], [37], 1);
        assert.equal(rows.length, 7);
    });

    it('projectRouteLines: 2 CVKD → nhân đôi, không trùng', () => {
        const rows = projectRouteLines([{ customer: 5, weekdays: [2], sequence: 1 }], [37, 38], 1);
        assert.equal(rows.length, 2);
        assert.deepEqual(rows.map((r) => r.saleman_id).sort(), [37, 38]);
    });

    it('projectRouteLines: tuyến KHÔNG GIỚI HẠN → mọi line chiếu mọi ngày, bỏ qua weekdays line', () => {
        const rows = projectRouteLines([{ customer: 5, weekdays: [2], sequence: 1 }], [37], 9, true);
        assert.equal(rows.length, 7); // 2..8 dù line chỉ khai T2
        assert.deepEqual(rows.map((r) => r.day_of_week).sort((a, b) => a - b), ALL_DAYS);
    });

    it('normalizeVisitWeekdays: 2..8 unique+sort; [] hoặc chứa 0 → []; loại ngoài khoảng', () => {
        assert.deepEqual(normalizeVisitWeekdays([4, 2, 2]), [2, 4]);
        assert.deepEqual(normalizeVisitWeekdays([0, 3]), []);     // chứa 0 = không giới hạn
        assert.deepEqual(normalizeVisitWeekdays([]), []);
        assert.deepEqual(normalizeVisitWeekdays(null), []);
        assert.deepEqual(normalizeVisitWeekdays([1, 9, 8, 5]), [5, 8]); // loại 1 và 9
        assert.deepEqual(normalizeVisitWeekdays(['3', '5']), [3, 5]);   // ép số
    });
});

describe('Mẫu import điểm bán · lib/excel', () => {
    const ex = require('../lib/excel');
    it('parseWeekdaysCell nhận CN(8) + bỏ trống/ngoài khoảng', () => {
        assert.deepEqual(ex.parseWeekdaysCell('2,4'), [2, 4]);
        assert.deepEqual(ex.parseWeekdaysCell('2,4,8'), [2, 4, 8]); // CN không còn bị rớt
        assert.deepEqual(ex.parseWeekdaysCell('8'), [8]);
        assert.deepEqual(ex.parseWeekdaysCell('0'), [0]);            // không giới hạn
        assert.deepEqual(ex.parseWeekdaysCell(''), []);
    });
    it('cột đầu là Mã tuyến (route_code) — để up nhiều tuyến', () => {
        assert.equal(ex.COLUMNS[0].key, 'route_code');
        assert.match(ex.COLUMNS[0].label, /tuyến/i);
    });
    it('routeLineToRow gắn route_code + weekdays nối dấu phẩy', () => {
        const r = ex.routeLineToRow({ freq: 'F4', weekdays: [2, 4], sequence: 3 }, { code: 'KH1', name: 'A' }, 'TUYEN01');
        assert.equal(r.route_code, 'TUYEN01');
        assert.equal(r.customer_code, 'KH1');
        assert.equal(r.weekdays, '2,4');
        assert.equal(r.sequence, 3);
    });
    it('NOTES có chú thích cho từng trường (in ở cuối bảng)', () => {
        assert.ok(ex.NOTES.length >= 6);
        assert.ok(ex.NOTES.join(' ').includes('Mã tuyến'));
        assert.ok(ex.NOTES.join(' ').includes('F1=1'));
        assert.ok(ex.NOTES.join(' ').includes('8=CN'));
    });
});

describe('Mẫu import điểm bán · lib/line_template (border + hướng dẫn cuối bảng)', () => {
    const tpl = require('../lib/line_template');
    const { COLUMNS, NOTES } = require('../lib/excel');
    // Fake aspose: ghi lại value + có gọi setBorder không, theo từng ô (r,c).
    function fakeCell() {
        const grid = new Map();
        const merges = [];
        const k = (r, c) => `${r},${c}`;
        const mkStyle = () => ({ _border: false,
            getFont: () => ({ setIsBold() {}, setSize() {}, setColor() {} }),
            setHorizontalAlignment() {}, setVerticalAlignment() {}, setIsTextWrapped() {},
            setBorder() { this._border = true; }, setForegroundColor() {}, setPattern() {} });
        const cells = {
            get(r, c) { const s = grid.get(k(r, c)) || {}; grid.set(k(r, c), s); return { putValue(v) { s.value = v; }, setStyle(st) { s.style = st; } }; },
            setColumnWidth() {}, setRowHeight() {}, merge(r, c, nr, nc) { merges.push([r, c, nr, nc]); },
        };
        const ws = { setName() {}, getCells: () => cells };
        const Cell = {
            Workbook: class { getWorksheets() { return { get: () => ws }; } createStyle() { return mkStyle(); } save() { return Buffer.from('xlsx'); } },
            TextAlignmentType: { Center: 1 },
            BorderType: { TopBorder: 1, BottomBorder: 2, LeftBorder: 3, RightBorder: 4 },
            CellBorderType: { Thin: 1 }, Color: { Black: 0, Gray: 1, fromArgb: () => 2 },
            BackgroundType: { Solid: 1 }, SaveFormat: { Xlsx: 1 },
        };
        return { Cell, grid, merges, k };
    }
    it('render: header có đủ nhãn cột (gồm Mã tuyến) + có border', () => {
        const fk = fakeCell();
        tpl.render(fk.Cell, [{ route_code: 'T1', customer_code: 'KH1', customer_name: 'A', freq: 'F4', weekdays: '2,4', sequence: 1 }]);
        COLUMNS.forEach((c, j) => assert.equal(fk.grid.get(fk.k(0, j)).value, c.label));
        assert.equal(fk.grid.get(fk.k(0, 0)).style._border, true); // header có border
        // dữ liệu ở dòng 1
        assert.equal(fk.grid.get(fk.k(1, 0)).value, 'T1');
        assert.equal(fk.grid.get(fk.k(1, 1)).value, 'KH1');
    });
    it('render: khối HƯỚNG DẪN in Ở CUỐI (sau dữ liệu + 1 dòng trống)', () => {
        const fk = fakeCell();
        const rows = [{ customer_code: 'KH1' }, { customer_code: 'KH2' }];
        tpl.render(fk.Cell, rows);
        const noteStart = rows.length + 2; // 2 data + 1 gap
        assert.equal(fk.grid.get(fk.k(noteStart, 0)).value, NOTES[0]);
        assert.equal(fk.grid.get(fk.k(noteStart + 1, 0)).value, NOTES[1]);
    });
    it('build_buffer: tuỳ aspose (macOS→null / Linux→Buffer); có _cell tiêm → Buffer', () => {
        // Không có aspose (vd máy dev macOS) → null; có aspose (Linux/CI) → Buffer Excel thật.
        if (tpl.load_aspose()) {
            assert.ok(Buffer.isBuffer(tpl.build_buffer([])));
        } else {
            assert.equal(tpl.build_buffer([]), null);
        }
        const fk = fakeCell();
        assert.ok(Buffer.isBuffer(tpl.build_buffer([{ customer_code: 'KH1' }], { _cell: fk.Cell })));
    });
});

describe('65A · cấu hình bước viếng thăm (route.visit_steps) — helper chuẩn hoá', () => {
    const CATALOG = ['checkin', 'order', 'display_photo', 'stock_check', 'note', 'checkout'];

    it('catalog 6 bước, khớp App (không có sync)', () => {
        assert.deepEqual(VISIT_STEP_CATALOG, CATALOG);
    });

    it('visitStepsFromRequired: dựng từ required_steps → 6 bước present, required theo danh sách', () => {
        const v = visitStepsFromRequired(['checkin', 'stock_check', 'checkout']);
        assert.equal(v.length, 6);
        assert.ok(v.every((x) => x.present === true));
        assert.deepEqual(v.filter((x) => x.required).map((x) => x.step), ['checkin', 'stock_check', 'checkout']);
        assert.equal(v[0].step, 'checkin');
        assert.equal(v[5].step, 'checkout');
    });

    it('normalize: tắt checkin/checkout → ÉP LẠI present+required', () => {
        const v = normalizeVisitSteps([
            { step: 'checkin', present: false, required: false },
            { step: 'order', present: true, required: false },
            { step: 'checkout', present: false, required: false },
        ]);
        const ci = v.find((x) => x.step === 'checkin');
        const co = v.find((x) => x.step === 'checkout');
        assert.deepEqual([ci.present, ci.required, co.present, co.required], [true, true, true, true]);
    });

    it('normalize: required mà present:false → present=true (bước bắt buộc phải hiện)', () => {
        const v = normalizeVisitSteps([{ step: 'note', present: false, required: true }]);
        const n = v.find((x) => x.step === 'note');
        assert.deepEqual([n.present, n.required], [true, true]);
    });

    it('normalize: loại step lạ + khử trùng, bù step thiếu (ẩn), checkin ĐẦU · checkout CUỐI', () => {
        const v = normalizeVisitSteps([
            { step: 'checkout', present: true, required: true },
            { step: 'hack', present: true, required: true },
            { step: 'order', present: true, required: true },
            { step: 'order', present: false, required: false }, // trùng → bỏ
            { step: 'checkin', present: true, required: true },
        ]);
        assert.deepEqual(v.map((x) => x.step), ['checkin', 'order', 'display_photo', 'stock_check', 'note', 'checkout']);
        assert.equal(v.find((x) => x.step === 'order').required, true, 'giữ bản đầu tiên khi trùng');
        const missing = v.find((x) => x.step === 'display_photo');
        assert.deepEqual([missing.present, missing.required], [false, false], 'step thiếu → bù dạng ẩn');
    });

    it('normalize: giữ thứ tự người dùng đặt cho các bước giữa', () => {
        const v = normalizeVisitSteps([
            { step: 'checkin', present: true, required: true },
            { step: 'note', present: true, required: false },
            { step: 'stock_check', present: true, required: true },
            { step: 'display_photo', present: false, required: false },
            { step: 'order', present: true, required: false },
            { step: 'checkout', present: true, required: true },
        ]);
        assert.deepEqual(v.map((x) => x.step), ['checkin', 'note', 'stock_check', 'display_photo', 'order', 'checkout']);
    });

    it('normalize: input rác (null/chuỗi/không phải mảng) → null (để caller fallback)', () => {
        assert.equal(normalizeVisitSteps(null), null);
        assert.equal(normalizeVisitSteps('abc'), null);
        assert.equal(normalizeVisitSteps([]), null);
    });

    it('requiredFromVisitSteps = các step present && required, đúng thứ tự', () => {
        const v = normalizeVisitSteps([
            { step: 'checkin', present: true, required: true },
            { step: 'note', present: true, required: true },
            { step: 'stock_check', present: false, required: false },
            { step: 'order', present: true, required: false },
            { step: 'checkout', present: true, required: true },
        ]);
        assert.deepEqual(requiredFromVisitSteps(v), ['checkin', 'note', 'checkout']);
    });
});

describe('65A · buildRules hai chiều visit_steps ⇄ required_steps', () => {
    it('chưa có visit_steps (default) → dựng từ required_steps mặc định; trải nghiệm y hệt cũ', () => {
        const r = buildRules();
        assert.deepEqual(r.required_steps, ['checkin', 'checkout']);
        assert.equal(r.visit_steps.length, 6);
        assert.ok(r.visit_steps.every((x) => x.present === true));
        assert.deepEqual(r.visit_steps.filter((x) => x.required).map((x) => x.step), ['checkin', 'checkout']);
    });

    it('chỉ có required_steps tuỳ chỉnh (DB cũ) → visit_steps required theo đó, không lệch', () => {
        const r = buildRules({ 'route.required_steps': '["checkin","display_photo","stock_check","checkout"]' });
        assert.deepEqual(r.required_steps, ['checkin', 'display_photo', 'stock_check', 'checkout']);
        assert.deepEqual(r.visit_steps.filter((x) => x.required).map((x) => x.step), ['checkin', 'display_photo', 'stock_check', 'checkout']);
    });

    it('có visit_steps → required_steps DẪN XUẤT = present && required (bỏ qua required_steps thô lệch)', () => {
        const r = buildRules({
            'route.required_steps': '["checkin","checkout"]',
            'route.visit_steps': JSON.stringify([
                { step: 'checkin', present: true, required: true },
                { step: 'stock_check', present: true, required: true },
                { step: 'order', present: false, required: false },
                { step: 'display_photo', present: true, required: false },
                { step: 'note', present: true, required: false },
                { step: 'checkout', present: true, required: true },
            ]),
        });
        assert.deepEqual(r.required_steps, ['checkin', 'stock_check', 'checkout']);
        assert.deepEqual(r.visit_steps.map((x) => x.step), ['checkin', 'stock_check', 'order', 'display_photo', 'note', 'checkout']);
        assert.equal(r.visit_steps.find((x) => x.step === 'order').present, false);
    });

    it('visit_steps hỏng (JSON lỗi / rỗng) → fallback dựng từ required_steps', () => {
        const r1 = buildRules({ 'route.visit_steps': '{bad json', 'route.required_steps': '["checkin","note","checkout"]' });
        assert.deepEqual(r1.required_steps, ['checkin', 'note', 'checkout']);
        assert.equal(r1.visit_steps.length, 6);
        const r2 = buildRules({ 'route.visit_steps': '' });
        assert.deepEqual(r2.required_steps, ['checkin', 'checkout']);
        const r3 = buildRules({ 'route.visit_steps': '[]' }); // giá trị seed mặc định = chưa cấu hình
        assert.deepEqual(r3.required_steps, ['checkin', 'checkout']);
        assert.equal(r3.visit_steps.length, 6);
    });

    it('seed DEFAULT_SETTINGS: mọi _value KHÔNG rỗng (res.setting validate _value bắt buộc → install() crash nếu rỗng)', () => {
        for (const s of DEFAULT_SETTINGS) {
            assert.ok(typeof s._value === 'string' && s._value.trim() !== '', `${s.id} có _value rỗng`);
        }
        const vs = DEFAULT_SETTINGS.find((s) => s.id === 'route.visit_steps');
        assert.equal(vs._value, '[]');
    });

    it('visit_steps tắt checkin/checkout trong DB (ghi tay) → rules vẫn ép bắt buộc', () => {
        const r = buildRules({ 'route.visit_steps': JSON.stringify([{ step: 'checkin', present: false, required: false }, { step: 'checkout', present: false, required: false }]) });
        assert.ok(r.required_steps.includes('checkin') && r.required_steps.includes('checkout'));
    });
});
