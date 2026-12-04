/**
 * Schema ajv cho input từ bên ngoài (CLAUDE.md: validate trước khi vào nghiệp vụ).
 *  - envelope ingest từ Lilog BTCOM (SPEC 4.1)
 *  - input/ctx của action từ web/app (SPEC 4.2)
 */
const Ajv = require('ajv');
const ajv = new Ajv({allErrors: true, coerceTypes: false});

const point = {
    type: 'object',
    properties: {
        name: {type: 'string', maxLength: 250},
        address: {type: 'string', maxLength: 1000},
        lat: {type: 'number', minimum: -90, maximum: 90},
        lng: {type: 'number', minimum: -180, maximum: 180},
        contact: {type: 'string', maxLength: 250},
        // YCBS-03 gói A: gói integ-xeca từ 2.0.0 gửi thêm hai trường riêng; vẫn nhận `contact` (gói cũ).
        contact_name: {type: 'string', maxLength: 200},
        contact_phone: {type: 'string', maxLength: 30},
    },
    required: ['name'],
    additionalProperties: false,
};

const date = {type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$'};

// Người nhận tại bến (YCBS-01 §5.1) — SĐT là PII.
const receiverSchema = {
    type: 'object', additionalProperties: false,
    properties: {
        name: {type: 'string', maxLength: 250}, phone: {type: 'string', maxLength: 30},
        time: {anyOf: [{type: 'string', minLength: 10}, {type: 'null'}]}, note: {type: 'string', maxLength: 250},
    },
};
const idStr = {anyOf: [{type: 'string', minLength: 1, maxLength: 50}, {type: 'integer'}]};

const ingestSchema = {
    type: 'object',
    properties: {
        event_type: {enum: ['transport_request.created', 'transport_request.updated', 'transport_request.cancelled',
            // YCBS-01 §11.2: Lilog báo đã xuất phiếu chuyển kho (b7) / sửa lô, hạn dùng sau b7.
            'transport_request.stock_shipped', 'transport_request.lot_updated',
            // YCBS-03 Gói J: thủ kho kho tổng không đồng ý số tài xế báo thiếu.
            'transport_request.shortage_declined',
            // YCBS-03 đợt 3, Gói D: Lilog đổi người nhận (họ tên, số điện thoại, ghi chú) — không đổi trạng thái, dòng hàng.
            'transport_request.receiver_updated']},
        event_id: {type: 'string', format: 'uuid'},
        timestamp: {type: 'string', minLength: 10},
        source: {type: 'string', minLength: 1, maxLength: 50},
        version: {const: 'v1'},
        payload: {
            type: 'object',
            properties: {
                source_id: idStr,
                source_code: {type: 'string', maxLength: 50},
                inventory_id: idStr,
                inventory_code: {type: 'string', maxLength: 50},
                leg: {enum: [1, 2]},
                owner_code: {type: 'string', minLength: 1, maxLength: 50},
                requested_date: date,
                pickup: point,
                drop_point: point,
                // Kho trung chuyển của đối tác (ADR XK-0006)
                hub: {
                    type: 'object', required: ['code'], additionalProperties: false,
                    properties: {
                        code: {type: 'string', minLength: 1, maxLength: 50}, name: {type: 'string', maxLength: 250},
                        partner: {type: 'string', maxLength: 50}, address: {type: 'string', maxLength: 1000},
                        lat: {type: 'number', minimum: -90, maximum: 90}, lng: {type: 'number', minimum: -180, maximum: 180},
                    },
                },
                reason: {type: 'string', maxLength: 250},
                by: {type: 'string', maxLength: 100},
                // YCBS-01 §5.1, §5.6
                group_code: {type: 'string', maxLength: 50},
                receiver: receiverSchema,
                v4_order_code: {type: 'string', maxLength: 50},
                edit_no: {type: 'integer', minimum: 0},
                // stock_shipped: số lần báo (0 = lần đầu, tăng khi thủ kho nhập lại phần chênh)
                report_no: {type: 'integer', minimum: 1},
                // YCBS-03 Gói C: "Tổng số kiện thực giao" thủ kho nhập khi "Xuất kho XECA" (không bắt buộc; gói 2.1.0 trở lên)
                handover_packs: {anyOf: [{type: 'integer', minimum: 0, maximum: 100000}, {type: 'null'}]},
                shipped_at: {type: 'string', minLength: 10},
                lines: {
                    type: 'array', minItems: 1, maxItems: 500,
                    items: {
                        type: 'object',
                        properties: {
                            source_line_id: idStr,
                            product_code: {type: 'string', minLength: 1, maxLength: 50},
                            product_name: {type: 'string', minLength: 1, maxLength: 250},
                            unit: {type: 'string', maxLength: 50},
                            qty: {type: 'number', minimum: 0},
                            // weight: tổng kg của dòng (bản cũ); unit_weight: kg/đơn vị tại lúc phát hành (YCBS-01 §6.1)
                            weight: {type: 'number', minimum: 0},
                            unit_weight: {type: 'number', minimum: 0},
                            unit_price: {type: 'number', minimum: 0},
                            pack_size: {anyOf: [{type: 'number', minimum: 0}, {type: 'null'}]},
                            // YCBS-03 Gói C: số kiện của Lilog theo dòng (qty_box), nhóm dòng phiếu (chặng 2) — gói 2.1.0 trở lên
                            qty_box: {anyOf: [{type: 'number', minimum: 0}, {type: 'null'}]},
                            box_group: {anyOf: [{type: 'string', maxLength: 50}, {type: 'null'}]},
                            // YCBS-03 đợt 3 (việc 12 — C4): nguồn số kiện — 'package' = gói tính từ quy cách (gói 2.2.0 trở lên)
                            qty_box_source: {anyOf: [{enum: ['lilog', 'package']}, {type: 'null'}]},
                            lot: {anyOf: [{type: 'string', maxLength: 50}, {type: 'null'}]},
                            // lot_updated: lô đang ghi trên XECA (để nhận diện dòng)
                            old_lot: {anyOf: [{type: 'string', maxLength: 50}, {type: 'null'}]},
                            expired_date: {anyOf: [date, {type: 'null'}]},
                        },
                        required: ['source_line_id'],
                        additionalProperties: false,
                    },
                },
            },
            required: ['source_id'],
            additionalProperties: false,
        },
    },
    required: ['event_type', 'event_id', 'timestamp', 'source', 'version', 'payload'],
    additionalProperties: false,
};

// uuid format không có sẵn trong ajv core -> khai báo regex.
ajv.addFormat('uuid', /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

// Ảnh chứng cứ lưu thời điểm chụp và toạ độ (YCBS-01 §12.4).
const photo = {
    type: 'object',
    properties: {
        url: {type: 'string', minLength: 1, maxLength: 1000}, kind: {enum: ['goods', 'receipt', 'tokhai', 'damage', 'other']},
        taken_at: {type: 'string', minLength: 10}, lat: {type: 'number', minimum: -90, maximum: 90}, lng: {type: 'number', minimum: -180, maximum: 180},
    },
    required: ['url'],
    additionalProperties: false,
};

const actInputSchema = {
    type: 'object',
    properties: {
        reason: {type: 'string', maxLength: 250},
        notes: {type: 'string', maxLength: 2000},
        photos: {type: 'array', maxItems: 10, items: photo},
        sn_driver: {type: 'integer', minimum: 1},
        hn_driver: {type: 'integer', minimum: 1},
        pickup_time: {type: 'string', minLength: 10},
        hn_arrive_time: {type: 'string', minLength: 10},
        trip: {type: 'string', format: 'uuid'},
        handover_code: {type: 'string', pattern: '^\\d{6}$'},
        // App bản cũ còn gửi biển số: nhận và bỏ qua (D09, YCBS-01 §5.4).
        vehicle_plate: {type: 'string', maxLength: 20},
        receiver: receiverSchema,
        bus_trip: {anyOf: [{type: 'string', maxLength: 50}, {type: 'null'}]},
        px_no: {type: 'string', maxLength: 50},
        no_signature: {type: 'boolean'},
        // YCBS-03 Gói C (lib/packs.js): số kiện thực nhận / thực giao; "Tổng số kiện thực giao" chặng 2 (thao tác set_packs, b17).
        packs_received: {type: 'integer', minimum: 0, maximum: 100000},
        handover_packs: {anyOf: [{type: 'integer', minimum: 0, maximum: 100000}, {type: 'null'}]},
        weight_report: {
            type: 'object', additionalProperties: false,
            properties: {product_code: {type: 'string', maxLength: 50}, sample_qty: {type: 'number', minimum: 0},
                sample_kg: {type: 'number', minimum: 0}},
        },
        confirm_method: {enum: ['pin', 'otp', 'signature']},
        confirm_by: {type: 'string', maxLength: 250},
        lines: {
            type: 'array', maxItems: 500,
            items: {
                type: 'object',
                properties: {
                    request_line: {type: 'string', format: 'uuid'},
                    qty: {type: 'number', minimum: 0},
                    reason: {type: 'string', maxLength: 250},
                    lot: {type: 'string', maxLength: 50},
                    expired_date: date,
                    mfg_date: date,
                    suggested_lot: {type: 'string', maxLength: 50},
                    suggested_expired_date: date,
                    damaged: {type: 'boolean'},
                },
                required: ['request_line'],
                additionalProperties: false,
            },
        },
    },
    additionalProperties: false,
};

const actCtxSchema = {
    type: 'object',
    properties: {
        op_id: {type: 'string', minLength: 8, maxLength: 100},
        client_time: {type: 'string', minLength: 10},
        lat: {type: 'number', minimum: -90, maximum: 90},
        lng: {type: 'number', minimum: -180, maximum: 180},
        device: {type: 'string', maxLength: 100},
        expected_version: {type: 'integer', minimum: 0},
        // YCBS-01 §12.3: app gửi phiên bản — thấp hơn bản tối thiểu thì UPGRADE_REQUIRED.
        app_version: {type: 'string', maxLength: 20},
        // Đồng hồ máy lúc gửi — server đo độ lệch (YCBS-01 §12.1).
        device_now: {type: 'string', minLength: 10},
    },
    additionalProperties: false,
};

// Lilog gọi XECA cấp số / lấy tệp in tờ khai (YCBS-01 §11.2).
const tokhaiSchema = {
    type: 'object', additionalProperties: false,
    required: ['source_id', 'printed_by'],
    properties: {
        source_system: {type: 'string', maxLength: 50}, source_id: idStr,
        printed_by: {type: 'string', minLength: 1, maxLength: 100}, reprint: {type: 'boolean'}, reason: {type: 'string', maxLength: 250},
    },
};

const validators = {
    ingest: ajv.compile(ingestSchema),
    actInput: ajv.compile(actInputSchema),
    actCtx: ajv.compile(actCtxSchema),
    tokhai: ajv.compile(tokhaiSchema),
};

class ValidationError extends Error {
    constructor(details){
        super('VALIDATION');
        this.code = 'VALIDATION';
        this.details = details;
    }
}

function assertValid(name, data){
    const fn = validators[name];
    if (!fn(data)){
        throw new ValidationError(fn.errors.map(e => `${e.instancePath || '/'} ${e.message}`));
    }
    return data;
}

module.exports = {assertValid, ValidationError, schemas: {ingestSchema, actInputSchema, actCtxSchema, tokhaiSchema}};
