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
    },
    required: ['name'],
    additionalProperties: false,
};

const date = {type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$'};
const idStr = {anyOf: [{type: 'string', minLength: 1, maxLength: 50}, {type: 'integer'}]};

const ingestSchema = {
    type: 'object',
    properties: {
        event_type: {enum: ['transport_request.created', 'transport_request.updated', 'transport_request.cancelled']},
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
                lines: {
                    type: 'array', minItems: 1, maxItems: 500,
                    items: {
                        type: 'object',
                        properties: {
                            source_line_id: idStr,
                            product_code: {type: 'string', minLength: 1, maxLength: 50},
                            product_name: {type: 'string', minLength: 1, maxLength: 250},
                            unit: {type: 'string', maxLength: 50},
                            qty: {type: 'number', exclusiveMinimum: 0},
                            weight: {type: 'number', exclusiveMinimum: 0},
                            lot: {type: 'string', maxLength: 50},
                            expired_date: date,
                        },
                        required: ['source_line_id', 'product_code', 'product_name', 'qty', 'weight'],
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

const photo = {
    type: 'object',
    properties: {url: {type: 'string', minLength: 1, maxLength: 1000}, kind: {enum: ['goods', 'receipt', 'damage', 'other']}},
    required: ['url'],
    additionalProperties: false,
};

const actInputSchema = {
    type: 'object',
    properties: {
        reason: {type: 'string', maxLength: 250},
        notes: {type: 'string', maxLength: 2000},
        photos: {type: 'array', maxItems: 20, items: photo},
        sn_driver: {type: 'integer', minimum: 1},
        hn_driver: {type: 'integer', minimum: 1},
        pickup_time: {type: 'string', minLength: 10},
        hn_arrive_time: {type: 'string', minLength: 10},
        trip: {type: 'string', format: 'uuid'},
        handover_code: {type: 'string', pattern: '^\\d{6}$'},
        vehicle_plate: {type: 'string', maxLength: 20},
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
    },
    additionalProperties: false,
};

const validators = {
    ingest: ajv.compile(ingestSchema),
    actInput: ajv.compile(actInputSchema),
    actCtx: ajv.compile(actCtxSchema),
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

module.exports = {assertValid, ValidationError, schemas: {ingestSchema, actInputSchema, actCtxSchema}};
