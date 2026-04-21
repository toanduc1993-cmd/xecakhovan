const Ajv = require('ajv');
const ajv = new Ajv({ allErrors: true, removeAdditional: false, coerceTypes: false });

const loginSchema = {
    type: 'object',
    required: ['username', 'password'],
    properties: {
        username: { type: 'string', minLength: 1, maxLength: 100 },
        password: { type: 'string', minLength: 1, maxLength: 200 },
        device: { type: 'string', minLength: 6, maxLength: 99 },
    },
    additionalProperties: false,
};

const refreshTokenSchema = {
    type: 'object',
    required: ['refreshToken', 'device'],
    properties: {
        refreshToken: { type: 'string', minLength: 1, maxLength: 300 },
        device: { type: 'string', minLength: 6, maxLength: 99 },
    },
    additionalProperties: false,
};

// /execute — client passes canonical model name (e.g. "sale.order") via JSON body.
// Allowed: [a-zA-Z0-9._]. No dash needed here.
const executeSchema = {
    type: 'object',
    required: ['model', 'method'],
    properties: {
        model: { type: 'string', minLength: 1, maxLength: 100, pattern: '^[a-zA-Z][a-zA-Z0-9._]*$' },
        method: { type: 'string', minLength: 1, maxLength: 100, pattern: '^[a-zA-Z][a-zA-Z0-9_]*$' },
        args: { type: 'array', maxItems: 20 },
        domains: { type: 'array' },
        options: { type: 'object' },
    },
    additionalProperties: true,
};

// /:model/:method — URL-based. Clients write dash in place of dot (e.g. "sale-order" → "sale.order")
// because dots in path segments are awkward. The handler reverses: req.params.model.replace(/-/g, '.').
// Dash is allowed in the pattern here only as URL-encoding, never in canonical model names.
// If a real model name ever contains a literal dash, revisit this scheme — the dot-replace would corrupt it.
const execute2ParamsSchema = {
    type: 'object',
    required: ['model', 'method'],
    properties: {
        model: { type: 'string', minLength: 1, maxLength: 100, pattern: '^[a-zA-Z][a-zA-Z0-9._-]*$' },
        method: { type: 'string', minLength: 1, maxLength: 100, pattern: '^[a-zA-Z][a-zA-Z0-9_]*$' },
    },
    additionalProperties: true,
};

// /:model/:method body — handler spreads array into positional args, or passes object as single arg.
// Accept either shape; array capped at 20 items (same as /execute.args) to bound argument count.
const execute2BodySchema = {
    oneOf: [
        { type: 'array', maxItems: 20 },
        { type: 'object' },
    ],
};

module.exports = {
    validateLogin: ajv.compile(loginSchema),
    validateRefreshToken: ajv.compile(refreshTokenSchema),
    validateExecute: ajv.compile(executeSchema),
    validateExecute2Params: ajv.compile(execute2ParamsSchema),
    validateExecute2Body: ajv.compile(execute2BodySchema),
    schemas: { loginSchema, refreshTokenSchema, executeSchema, execute2ParamsSchema, execute2BodySchema },
};
