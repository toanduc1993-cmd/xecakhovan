const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { parse, evaluate } = require('../lib/kpi_formula');

describe('kpi_formula · tính đúng biểu thức', () => {
    const CASES = [
        ['2 + 3 * 4', {}, 14],
        ['(2 + 3) * 4', {}, 20],
        ['10 - 4 - 3', {}, 3],            // trừ kết hợp trái
        ['20 / 2 / 5', {}, 2],            // chia kết hợp trái
        ['2 + 10 / 5 - 1', {}, 3],
        ['-5 + 10', {}, 5],               // trừ một ngôi
        ['2 * -3', {}, -6],
        ['-(2 + 3)', {}, -5],
        ['+5 - 2', {}, 3],                // cộng một ngôi bỏ qua
        ['1.5 * 2', {}, 3],
        ['((1 + 2) * (3 + 4))', {}, 21],
    ];
    for (const [expr, vars, expected] of CASES) {
        it(`${expr} = ${expected}`, () => {
            assert.equal(evaluate(parse(expr), vars), expected);
        });
    }
});

describe('kpi_formula · hàm min/max/abs/round', () => {
    it('min nhiều đối số', () => {
        assert.equal(evaluate('min(5, 2, 8)'), 2);
    });
    it('max với biểu thức con', () => {
        assert.equal(evaluate('max(10, 2 * 6)'), 12);
    });
    it('abs số âm', () => {
        assert.equal(evaluate('abs(-7)'), 7);
        assert.equal(evaluate('abs(3 - 10)'), 7);
    });
    it('round 1 đối số', () => {
        assert.equal(evaluate('round(2.5)'), 3);
        assert.equal(evaluate('round(2.4)'), 2);
    });
    it('round 2 đối số (số chữ số thập phân)', () => {
        assert.equal(evaluate('round(2.345, 2)'), 2.35);
        assert.equal(evaluate('round(123.456, 1)'), 123.5);
    });
    it('hàm lồng nhau', () => {
        assert.equal(evaluate('min(max(1, 2), abs(-3))'), 2);
    });
    it('abs quá 1 đối số → lỗi cú pháp', () => {
        assert.throws(() => parse('abs(1, 2)'), /tối đa 1 đối số/);
    });
    it('min() rỗng → lỗi cú pháp', () => {
        assert.throws(() => parse('min()'), /sai cú pháp/);
    });
    it('hàm lạ bị từ chối', () => {
        assert.throws(() => parse('pow(2, 3)'), /không được hỗ trợ/);
    });
    it('tên hàm dùng như biến bị từ chối', () => {
        assert.throws(() => parse('min + 1'), /là tên hàm/);
    });
});

describe('kpi_formula · biến', () => {
    it('biến target/actual (§5.2)', () => {
        const parsed = parse('actual / target * 100');
        assert.deepEqual([...parsed.vars].sort(), ['actual', 'target']);
        assert.equal(evaluate(parsed, { actual: 80, target: 100 }), 80);
    });
    it('biến mã metric kiểu DS_COMBO', () => {
        assert.equal(evaluate('DS_COMBO + DS_BAC_THANG', { DS_COMBO: 1, DS_BAC_THANG: 2 }), 3);
    });
    it('biến giá trị chuỗi số vẫn tính được', () => {
        assert.equal(evaluate('x * 2', { x: '21' }), 42);
    });
    it('biến không khai báo → throw', () => {
        assert.throws(() => evaluate('a + b', { a: 1 }), /Biến "b" không được khai báo/);
    });
    it('biến không phải số → throw', () => {
        assert.throws(() => evaluate('x + 1', { x: 'abc' }), /không phải là số/);
    });
});

describe('kpi_formula · lỗi cú pháp', () => {
    const BAD = [
        ['', /công thức trống/],
        ['   ', /công thức trống/],
        ['2 +', /kết thúc khi đang chờ toán hạng/],
        ['* 3', /thiếu toán hạng/],
        ['(*3)', /thiếu toán hạng/],
        ['2 ** 3', /thiếu toán hạng/],
        ['2 3', /thiếu toán tử/],
        ['a b', /thiếu toán tử/],
        ['((1)', /thiếu ngoặc đóng/],
        ['1)', /thừa ngoặc đóng/],
        ['()', /thiếu toán hạng trước "\)"/],
        ['1, 2', /nằm ngoài lời gọi hàm/],
        ['(1, 2)', /nằm ngoài lời gọi hàm/],
        ['min(1,)', /thiếu toán hạng/],
        ['2(3)', /thiếu toán tử/],
    ];
    for (const [expr, re] of BAD) {
        it(`"${expr}" bị từ chối`, () => {
            assert.throws(() => parse(expr), re);
        });
    }
    it('công thức quá 1000 ký tự bị từ chối', () => {
        assert.throws(() => parse('1 + '.repeat(300) + '1'), /quá dài/);
    });
    it('parse không phải chuỗi → throw', () => {
        assert.throws(() => parse(null), /công thức trống/);
        assert.throws(() => parse(123), /công thức trống/);
    });
    it('evaluate với parsed hỏng → throw', () => {
        assert.throws(() => evaluate({ foo: 1 }), /cần kết quả từ parse/);
    });
});

describe('kpi_formula · chia cho 0', () => {
    it('hằng số chia 0 → throw', () => {
        assert.throws(() => evaluate('1 / 0'), /chia cho 0/i);
    });
    it('biến chia 0 → throw', () => {
        assert.throws(() => evaluate('x / y', { x: 1, y: 0 }), /chia cho 0/i);
    });
    it('chia gần 0 vẫn hữu hạn', () => {
        assert.equal(evaluate('1 / 0.5'), 2);
    });
});

describe('kpi_formula · từ chối code độc hại như lỗi cú pháp (không eval)', () => {
    const MALICIOUS = [
        'process.exit()',
        "require('fs')",
        '1; DROP TABLE kpi_definition',
        'console.log(1)',
        '`${process.env}`',
        'a = 1',
        'x => x * 2',
        '{}.constructor',
        'new Function("return 1")',
        'global["process"]',
        '__proto__.polluted = 1',
        'eval(1)',
    ];
    for (const expr of MALICIOUS) {
        it(`"${expr}" bị từ chối`, () => {
            assert.throws(() => parse(expr), /sai cú pháp|không được hỗ trợ/);
        });
    }
    it('nguồn module không chứa eval/new Function', () => {
        const fs = require('node:fs');
        // Loại comment trước khi soi — header lib có nhắc "không eval()".
        const src = fs.readFileSync(require.resolve('../lib/kpi_formula'), 'utf8')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/\/\/.*$/gm, '');
        assert.ok(!/\beval\s*\(/.test(src), 'không được dùng eval()');
        assert.ok(!/new\s+Function/.test(src), 'không được dùng new Function');
    });
});
