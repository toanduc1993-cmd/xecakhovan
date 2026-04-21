exports.ok = function(data, meta) {
    return { data, error: null, meta: meta || {} };
};

exports.fail = function(code, message, extra) {
    const error = { code, message };
    if (extra && typeof extra === 'object') {
        if (extra.request_id) error.request_id = extra.request_id;
        if (extra.context) error.context = extra.context;
        if (extra.details) error.details = extra.details;
    }
    return { data: null, error };
};
