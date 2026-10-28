const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {assertValid} = require('../lib/validators');
const {formatMessage} = require('../lib/notifier');

function envelope(over = {}){
    return Object.assign({
        event_type: 'transport_request.created',
        event_id: '5b1f0c7e-8d8e-4a53-9c1e-2f6a3b9d0a11',
        timestamp: '2026-10-01T08:00:00+07:00',
        source: 'lilog-btcom',
        version: 'v1',
        payload: {
            source_id: 123, leg: 1, owner_code: 'BTCOM', requested_date: '2026-10-02',
            pickup: {name: 'Kho tổng BTCOM'}, drop_point: {name: 'Kho Sao Nghệ'},
            lines: [{source_line_id: 1, product_code: 'SP01', product_name: 'Gạo', qty: 10, weight: 250}],
        },
    }, over);
}

describe('Ingest envelope schema', () => {
    it('should accept a valid created envelope', () => {
        assert.doesNotThrow(() => assertValid('ingest', envelope()));
    });

    it('should reject unknown event_type, wrong version and extra fields', () => {
        assert.throws(() => assertValid('ingest', envelope({event_type: 'order.created'})), /VALIDATION/);
        assert.throws(() => assertValid('ingest', envelope({version: 'v2'})), /VALIDATION/);
        assert.throws(() => assertValid('ingest', envelope({hacker: 1})), /VALIDATION/);
    });

    it('should reject negative quantity and bad dates (qty 0 allowed: stock_shipped after adjustment — ingest checks qty > 0 on create)', () => {
        const e = envelope();
        e.payload.lines[0].qty = -1;
        assert.throws(() => assertValid('ingest', e), /VALIDATION/);
        const z = envelope();
        z.payload.lines[0].qty = 0;
        assert.doesNotThrow(() => assertValid('ingest', z));
        const e2 = envelope();
        e2.payload.requested_date = '02/10/2026';
        assert.throws(() => assertValid('ingest', e2), /VALIDATION/);
    });

    it('should reject a non-uuid event_id', () => {
        assert.throws(() => assertValid('ingest', envelope({event_id: '123'})), /VALIDATION/);
    });
});

describe('Action input schema', () => {
    it('should reject unknown fields (không cho gửi status trực tiếp)', () => {
        assert.throws(() => assertValid('actInput', {status: 'closed'}), /VALIDATION/);
    });

    it('should accept a pick_up input', () => {
        assert.doesNotThrow(() => assertValid('actInput', {
            lines: [{request_line: '5b1f0c7e-8d8e-4a53-9c1e-2f6a3b9d0a11', qty: 3}],
            photos: [{url: '/attachments/a.jpg', kind: 'goods'}], confirm_method: 'pin', confirm_by: 'Thủ kho',
        }));
    });

    it('should reject a handover code that is not 6 digits', () => {
        assert.throws(() => assertValid('actInput', {handover_code: '12345'}), /VALIDATION/);
    });

    it('should validate ctx coordinates range', () => {
        assert.throws(() => assertValid('actCtx', {lat: 200}), /VALIDATION/);
        assert.doesNotThrow(() => assertValid('actCtx', {lat: 21, lng: 105.8, op_id: 'op-12345678'}));
    });
});

describe('Notifier message', () => {
    it('should not contain PII and should flag discrepancies', () => {
        const msg = formatMessage({code: 'KV1-261001-00001', step: 9, to_status: 'handed_over', actor: 'sn_driver1', diff: 2});
        assert.match(msg, /KV1-261001-00001/);
        assert.match(msg, /2 dòng chênh lệch/);
        assert.doesNotMatch(msg, /\d{9,}/, 'không chứa số điện thoại');
    });
});
