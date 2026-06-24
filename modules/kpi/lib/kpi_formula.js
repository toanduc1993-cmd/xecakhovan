/**
 * lib/kpi_formula.js — Parser biểu thức điều kiện KPI (§5.2 docs/kpi-module-design.md).
 *
 * Tokenizer + shunting-yard TỰ VIẾT, TUYỆT ĐỐI không eval()/new Function().
 * Chỉ hỗ trợ: số, biến [A-Za-z_][A-Za-z0-9_]*, toán tử + - * / ( ), dấu phẩy
 * trong lời gọi hàm, và 4 hàm min/max/abs/round. Mọi thứ khác → lỗi cú pháp.
 *
 * API:
 * - parse(expr)            → { rpn, vars } (RPN đã kiểm tra cú pháp) hoặc throw
 * - evaluate(parsed, vars) → number; biến không khai báo / chia 0 → throw
 */

const MAX_LENGTH = 1000;

const FUNCTIONS = {
    min: { min_args: 1, max_args: Infinity, fn: (...a) => Math.min(...a) },
    max: { min_args: 1, max_args: Infinity, fn: (...a) => Math.max(...a) },
    abs: { min_args: 1, max_args: 1, fn: (x) => Math.abs(x) },
    round: {
        min_args: 1,
        max_args: 2,
        fn: (x, digits) => {
            const factor = 10 ** (digits === undefined ? 0 : digits);
            return Math.round(x * factor) / factor;
        },
    },
};

// Ưu tiên toán tử: neg (trừ một ngôi) > * / > + -
const BINARY_OPS = {
    '+': { prec: 1, fn: (a, b) => a + b },
    '-': { prec: 1, fn: (a, b) => a - b },
    '*': { prec: 2, fn: (a, b) => a * b },
    '/': {
        prec: 2,
        fn: (a, b) => {
            if (b === 0) {
                throw new Error('Phép chia cho 0 trong công thức');
            }
            return a / b;
        },
    },
};
const NEG_PREC = 3;

function syntaxError(detail) {
    return new Error(`Công thức sai cú pháp: ${detail}`);
}

function tokenize(expr) {
    const tokens = [];
    let i = 0;
    while (i < expr.length) {
        const ch = expr[i];
        if (/\s/.test(ch)) {
            i += 1;
            continue;
        }
        const rest = expr.slice(i);
        const num = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(rest);
        if (num) {
            tokens.push({ t: 'num', v: Number(num[0]), pos: i });
            i += num[0].length;
            continue;
        }
        const ident = /^[A-Za-z_][A-Za-z0-9_]*/.exec(rest);
        if (ident) {
            tokens.push({ t: 'ident', v: ident[0], pos: i });
            i += ident[0].length;
            continue;
        }
        if ('+-*/'.includes(ch)) {
            tokens.push({ t: 'op', v: ch, pos: i });
            i += 1;
            continue;
        }
        if (ch === '(' || ch === ')' || ch === ',') {
            tokens.push({ t: ch, pos: i });
            i += 1;
            continue;
        }
        throw syntaxError(`ký tự không hợp lệ "${ch}" (vị trí ${i + 1})`);
    }
    return tokens;
}

/**
 * parse(expr) → { rpn, vars } — dịch biểu thức sang RPN (mảng node thuần để
 * evaluate chạy không cần parse lại), throw Error tiếng Việt khi sai cú pháp.
 */
function parse(expr) {
    if (typeof expr !== 'string' || !expr.trim()) {
        throw syntaxError('công thức trống');
    }
    if (expr.length > MAX_LENGTH) {
        throw syntaxError(`công thức quá dài (tối đa ${MAX_LENGTH} ký tự)`);
    }
    const tokens = tokenize(expr);
    const output = [];
    const stack = [];
    const vars = new Set();
    let expectOperand = true;

    function popOps(minPrec) {
        while (stack.length > 0) {
            const top = stack[stack.length - 1];
            if (top.t !== 'op' || top.prec < minPrec) {
                break;
            }
            output.push(stack.pop());
        }
    }
    function popUntilParen(context) {
        while (stack.length > 0 && stack[stack.length - 1].t !== '(') {
            output.push(stack.pop());
        }
        if (stack.length === 0) {
            throw syntaxError(context);
        }
    }

    for (let k = 0; k < tokens.length; k++) {
        const tok = tokens[k];
        if (tok.t === 'num') {
            if (!expectOperand) {
                throw syntaxError(`thiếu toán tử trước số "${tok.v}"`);
            }
            output.push({ t: 'num', v: tok.v });
            expectOperand = false;
        } else if (tok.t === 'ident') {
            if (!expectOperand) {
                throw syntaxError(`thiếu toán tử trước "${tok.v}"`);
            }
            const isCall = tokens[k + 1] && tokens[k + 1].t === '(';
            if (isCall) {
                if (!FUNCTIONS[tok.v]) {
                    throw syntaxError(`hàm "${tok.v}" không được hỗ trợ (chỉ min, max, abs, round)`);
                }
                stack.push({ t: 'fn', name: tok.v, argc: 1 });
                stack.push({ t: '(', from_fn: true });
                k += 1; // đã tiêu thụ '('
                expectOperand = true;
            } else {
                if (FUNCTIONS[tok.v]) {
                    throw syntaxError(`"${tok.v}" là tên hàm, phải gọi dạng ${tok.v}(...)`);
                }
                output.push({ t: 'var', name: tok.v });
                vars.add(tok.v);
                expectOperand = false;
            }
        } else if (tok.t === 'op') {
            if (expectOperand) {
                if (tok.v === '-') {
                    stack.push({ t: 'op', v: 'neg', prec: NEG_PREC, unary: true });
                } else if (tok.v !== '+') {
                    // '+' một ngôi cho phép và bỏ qua; '*' '/' thiếu toán hạng
                    throw syntaxError(`thiếu toán hạng trước "${tok.v}"`);
                }
            } else {
                popOps(BINARY_OPS[tok.v].prec);
                stack.push({ t: 'op', v: tok.v, prec: BINARY_OPS[tok.v].prec });
                expectOperand = true;
            }
        } else if (tok.t === '(') {
            if (!expectOperand) {
                throw syntaxError('thiếu toán tử trước "("');
            }
            stack.push({ t: '(', from_fn: false });
            expectOperand = true;
        } else if (tok.t === ',') {
            if (expectOperand) {
                throw syntaxError('thiếu toán hạng trước ","');
            }
            popUntilParen('dấu "," nằm ngoài lời gọi hàm');
            const paren = stack[stack.length - 1];
            if (!paren.from_fn) {
                throw syntaxError('dấu "," nằm ngoài lời gọi hàm');
            }
            stack[stack.length - 2].argc += 1;
            expectOperand = true;
        } else if (tok.t === ')') {
            if (expectOperand) {
                throw syntaxError('thiếu toán hạng trước ")"');
            }
            popUntilParen('thừa ngoặc đóng ")"');
            const paren = stack.pop();
            if (paren.from_fn) {
                const fnEntry = stack.pop();
                const spec = FUNCTIONS[fnEntry.name];
                if (fnEntry.argc < spec.min_args) {
                    throw syntaxError(`hàm ${fnEntry.name}() cần ít nhất ${spec.min_args} đối số`);
                }
                if (fnEntry.argc > spec.max_args) {
                    throw syntaxError(`hàm ${fnEntry.name}() nhận tối đa ${spec.max_args} đối số`);
                }
                output.push({ t: 'fn', name: fnEntry.name, argc: fnEntry.argc });
            }
            expectOperand = false;
        }
    }

    if (expectOperand) {
        throw syntaxError('công thức kết thúc khi đang chờ toán hạng');
    }
    while (stack.length > 0) {
        const top = stack.pop();
        if (top.t === '(') {
            throw syntaxError('thiếu ngoặc đóng ")"');
        }
        output.push(top);
    }

    // Kiểm chứng độ sâu stack RPN — bắt mọi trường hợp lọt lưới state machine.
    let depth = 0;
    for (const node of output) {
        if (node.t === 'num' || node.t === 'var') {
            depth += 1;
        } else if (node.t === 'fn') {
            depth -= node.argc - 1;
        } else if (node.v !== 'neg') {
            depth -= 1;
        }
        if (depth < 1) {
            throw syntaxError('biểu thức không hợp lệ');
        }
    }
    if (depth !== 1) {
        throw syntaxError('biểu thức không trả về đúng một giá trị');
    }

    return { rpn: output, vars: [...vars] };
}

/**
 * evaluate(parsed, vars) → number. `parsed` là kết quả parse() hoặc chuỗi công
 * thức (tự parse). Biến không khai báo trong `vars` → throw.
 */
function evaluate(parsed, vars) {
    if (typeof parsed === 'string') {
        parsed = parse(parsed);
    }
    if (!parsed || !Array.isArray(parsed.rpn)) {
        throw new Error('evaluate() cần kết quả từ parse() hoặc chuỗi công thức');
    }
    const values = vars || {};
    const stack = [];
    for (const node of parsed.rpn) {
        if (node.t === 'num') {
            stack.push(node.v);
        } else if (node.t === 'var') {
            if (!Object.prototype.hasOwnProperty.call(values, node.name)) {
                throw new Error(`Biến "${node.name}" không được khai báo`);
            }
            const v = Number(values[node.name]);
            if (Number.isNaN(v)) {
                throw new Error(`Biến "${node.name}" không phải là số`);
            }
            stack.push(v);
        } else if (node.t === 'fn') {
            const args = stack.splice(-node.argc);
            stack.push(FUNCTIONS[node.name].fn(...args));
        } else if (node.v === 'neg') {
            stack.push(-stack.pop());
        } else {
            const b = stack.pop();
            const a = stack.pop();
            stack.push(BINARY_OPS[node.v].fn(a, b));
        }
    }
    const result = stack[0];
    if (typeof result !== 'number' || !Number.isFinite(result)) {
        throw new Error('Công thức không trả về số hữu hạn');
    }
    return result;
}

module.exports = { parse, evaluate, FUNCTIONS, MAX_LENGTH };
