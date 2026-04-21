const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 200;

exports.parse = function(query) {
    let limit = parseInt(query.limit, 10);
    let offset = parseInt(query.offset, 10);
    if (isNaN(limit) || limit <= 0) limit = DEFAULT_LIMIT;
    if (limit > MAX_LIMIT) limit = MAX_LIMIT;
    if (isNaN(offset) || offset < 0) offset = 0;
    return { limit, offset };
};

exports.meta = function(total, limit, offset) {
    return { total, limit, offset };
};
