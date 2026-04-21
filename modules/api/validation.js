const { fail } = require('template-core/lib/response');

function formatErrors(errors) {
    return (errors || []).map(e => ({
        path: e.instancePath || e.dataPath || '',
        message: e.message,
        params: e.params,
    }));
}

function failResponse(message, validator, req) {
    return fail('VALIDATION_ERROR', message, {
        request_id: req && req.id,
        details: formatErrors(validator.errors),
    });
}

function validateBody(validator) {
    return function (req, res, next) {
        if (!validator(req.body)) {
            return res.status(400).json(failResponse('Invalid request body', validator, req));
        }
        next();
    };
}

function validateParams(validator) {
    return function (req, res, next) {
        if (!validator(req.params)) {
            return res.status(400).json(failResponse('Invalid path parameters', validator, req));
        }
        next();
    };
}

module.exports = { validateBody, validateParams, formatErrors };
