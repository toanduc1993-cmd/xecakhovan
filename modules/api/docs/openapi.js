const spec = {
    openapi: '3.0.3',
    info: {
        title: 'Liberico Logistics API',
        version: '2.0.0',
        description: `REST API cho Lilog — xác thực, thực thi model, upload ảnh POD.

## Versioning

Hai version song song, dùng chung handler logic:

| Version | Base URL | Response shape | Trạng thái |
|---|---|---|---|
| **v2** | \`/api/v2\` | \`{data, error, meta}\` (\`ApiResponse\`) | **Current** — client mới dùng |
| v1 | \`/api/v1\` | Legacy — xem từng endpoint | Deprecated, xoá 2 sprint sau khi v2 ổn định |

Swagger UI mặc định test trên server đầu (\`/api/v2\`). Để test v1, đổi server dropdown ở góc trên phải.

**Sự khác biệt shape v1 vs v2** cho từng endpoint được mô tả trong phần "description" của mỗi operation.`,
    },
    servers: [
        { url: '/api/v2', description: 'v2 (current) — envelope {data, error, meta}' },
        { url: '/api/v1', description: 'v1 (legacy, deprecated) — legacy shape' },
    ],
    components: {
        securitySchemes: {
            bearerAuth: {
                type: 'http',
                scheme: 'bearer',
                bearerFormat: 'JWT',
            },
            basicAuth: {
                type: 'http',
                scheme: 'basic',
            },
        },
        schemas: {
            ApiResponse: {
                type: 'object',
                description: 'v2 envelope. Tất cả endpoint v2 dùng shape này.',
                properties: {
                    data: { description: 'Kết quả thành công, null nếu lỗi' },
                    error: {
                        nullable: true,
                        type: 'object',
                        properties: {
                            code: { type: 'string', example: 'API_ERROR' },
                            message: { type: 'string' },
                            request_id: {
                                type: 'string',
                                description: 'Request ID từ header X-Request-Id — dùng để tra log.',
                            },
                            details: {
                                type: 'array',
                                description: 'Chi tiết lỗi validation (AJV errors).',
                                items: { type: 'object' },
                            },
                            context: {
                                type: 'object',
                                description: 'Ngữ cảnh bổ sung của lỗi.',
                            },
                        },
                    },
                    meta: {
                        type: 'object',
                        description: 'Pagination hoặc metadata tuỳ endpoint',
                    },
                },
            },
            V1LegacyOkResult: {
                type: 'object',
                description: 'v1 legacy shape cho write/execute/execute2. Success.',
                properties: {
                    ok: { type: 'boolean', example: true },
                    message: { type: 'string', example: 'Thành công!' },
                    result: { description: 'Kết quả (tương đương `data` trong v2)' },
                },
            },
            V1LegacyOkDelete: {
                type: 'object',
                description: 'v1 legacy shape cho delete. Success.',
                properties: {
                    ok: { type: 'boolean', example: true },
                    message: { type: 'string', example: '3 record deleted.' },
                },
            },
            V1LegacyError: {
                type: 'object',
                description: 'v1 legacy shape cho error (write/execute/delete).',
                properties: {
                    ok: { type: 'boolean', example: false },
                    message: { type: 'string' },
                },
            },
            V1LegacySearchResponse: {
                type: 'object',
                description: 'v1 legacy shape cho search.',
                properties: {
                    data: { type: 'array', items: {} },
                    meta: {
                        type: 'object',
                        properties: {
                            page: { type: 'integer' },
                            pages: { type: 'integer' },
                            perpage: { type: 'integer' },
                            total: { type: 'integer' },
                        },
                    },
                },
            },
            V1LegacyLoginResponse: {
                type: 'object',
                description: 'v1 legacy shape cho login/refresh — giống nội dung `data` của v2 envelope.',
                properties: {
                    token: { type: 'string' },
                    exp: { type: 'integer' },
                    refreshToken: { type: 'string', nullable: true },
                },
            },
            LoginRequest: {
                type: 'object',
                required: ['username', 'password'],
                properties: {
                    username: { type: 'string', example: 'admin' },
                    password: { type: 'string', format: 'password' },
                    device: {
                        type: 'string',
                        minLength: 6,
                        maxLength: 99,
                        description: 'Device ID để nhận refresh token (optional)',
                        example: 'mobile-android-v2',
                    },
                },
            },
            LoginResponse: {
                type: 'object',
                properties: {
                    token: { type: 'string', description: 'JWT access token, hết hạn sau 15 phút' },
                    exp: { type: 'integer', description: 'Unix timestamp hết hạn' },
                    refreshToken: {
                        type: 'string',
                        nullable: true,
                        description: 'Refresh token (chỉ trả về khi gửi device)',
                    },
                },
            },
            ExecuteRequest: {
                type: 'object',
                required: ['model', 'method'],
                properties: {
                    model: {
                        type: 'string',
                        example: 'sale.order',
                        description: 'Tên model. Không được dùng sys.*, res.* (trừ res.address.entity), user, role.',
                    },
                    method: {
                        type: 'string',
                        example: 'set_status',
                        description: 'Tên method. Không được dùng init, sync, hoặc method bắt đầu bằng _.',
                    },
                    args: {
                        type: 'array',
                        description: 'Danh sách arguments truyền vào method (spread). Ưu tiên hơn domains.',
                        example: [123, 50],
                    },
                    domains: {
                        type: 'array',
                        description: 'Filter domains, dùng khi không có args. Format: [[field, op, value], ...]',
                        example: [['status', '=', 30]],
                    },
                    options: {
                        type: 'object',
                        description: 'Query options (limit, offset, orderBy). Key bắt đầu bằng _ bị bỏ qua.',
                    },
                },
            },
        },
    },
    paths: {
        '/login': {
            post: {
                tags: ['Authentication'],
                summary: 'Đăng nhập — nhận JWT access token',
                description: `Rate limit: 10 req/15 phút per IP.

**Response shape:**
- v2 → \`ApiResponse\` với \`data: { token, exp, refreshToken }\`.
- v1 → legacy \`{ token, exp, refreshToken }\` trực tiếp. Error → body \`{}\` rỗng, status 401.`,
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/LoginRequest' } } },
                },
                responses: {
                    200: {
                        description: 'Đăng nhập thành công',
                        content: {
                            'application/json': {
                                schema: {
                                    oneOf: [
                                        { $ref: '#/components/schemas/ApiResponse' },
                                        { $ref: '#/components/schemas/V1LegacyLoginResponse' },
                                    ],
                                },
                            },
                        },
                    },
                    401: { description: 'Sai username/password' },
                },
            },
        },
        '/refresh-token': {
            post: {
                tags: ['Authentication'],
                summary: 'Làm mới JWT bằng refresh token',
                description: `**Response shape:**
- v2 → \`ApiResponse\` với \`data: { token, exp, refreshToken }\`.
- v1 → legacy \`{ token, exp, refreshToken }\` trực tiếp. Error → \`{ message: "Unauthenticated" }\`, status 401.`,
                requestBody: {
                    required: true,
                    content: {
                        'application/json': {
                            schema: {
                                type: 'object',
                                required: ['refreshToken', 'device'],
                                properties: {
                                    refreshToken: { type: 'string' },
                                    device: { type: 'string', minLength: 6, maxLength: 99 },
                                },
                            },
                        },
                    },
                },
                responses: {
                    200: {
                        description: 'Token mới',
                        content: {
                            'application/json': {
                                schema: {
                                    oneOf: [
                                        { $ref: '#/components/schemas/ApiResponse' },
                                        { $ref: '#/components/schemas/V1LegacyLoginResponse' },
                                    ],
                                },
                            },
                        },
                    },
                    401: { description: 'Token không hợp lệ hoặc hết hạn' },
                },
            },
        },
        '/execute': {
            post: {
                tags: ['Model API'],
                summary: 'Gọi method trên bất kỳ model nào',
                description: `Generic RPC endpoint. Yêu cầu xác thực JWT, Basic Auth, hoặc AuthToken. Hỗ trợ Idempotency-Key header để retry-safe.

**Response shape:**
- v2 success → \`ApiResponse\` với \`data: <result>\`.
- v2 error → \`ApiResponse\` với \`error: { code, message, request_id }\`, status có thể 200/400/401.
- v1 success → \`{ ok: true, message: "Thành công!", result }\`.
- v1 error → \`{ ok: false, message }\`, status **luôn 200** (legacy behavior).`,
                security: [{ bearerAuth: [] }, { basicAuth: [] }],
                parameters: [
                    {
                        name: 'Idempotency-Key',
                        in: 'header',
                        required: false,
                        schema: { type: 'string', minLength: 8, maxLength: 128, pattern: '^[A-Za-z0-9_.:-]+$' },
                        description: 'Client-supplied idempotency key. Cùng key + cùng body trong 24h sẽ replay response cached. Cùng key + body khác sẽ trả 409.',
                    },
                ],
                requestBody: {
                    required: true,
                    content: { 'application/json': { schema: { $ref: '#/components/schemas/ExecuteRequest' } } },
                },
                responses: {
                    200: {
                        description: 'Kết quả thực thi',
                        content: {
                            'application/json': {
                                schema: {
                                    oneOf: [
                                        { $ref: '#/components/schemas/ApiResponse' },
                                        { $ref: '#/components/schemas/V1LegacyOkResult' },
                                        { $ref: '#/components/schemas/V1LegacyError' },
                                    ],
                                },
                            },
                        },
                    },
                    400: { description: 'Validation error hoặc Idempotency-Key không hợp lệ' },
                    401: { description: 'Chưa xác thực' },
                    409: { description: 'Idempotency-Key đã dùng với body khác' },
                },
            },
        },
        '/{model}/{method}': {
            post: {
                tags: ['Model API'],
                summary: 'Gọi method theo kiểu REST URL (model dùng - thay vì .)',
                description: `Ví dụ: \`POST /api/v2/sale-order/set_status\`. Yêu cầu JWT hoặc Basic Auth.

**Response shape:** giống \`/execute\` — v2 dùng \`ApiResponse\`, v1 dùng legacy \`{ok, message, result}\`.`,
                security: [{ bearerAuth: [] }, { basicAuth: [] }],
                parameters: [
                    {
                        name: 'model',
                        in: 'path',
                        required: true,
                        schema: { type: 'string' },
                        description: 'Tên model dùng dấu - thay vì . (vd: sale-order)',
                        example: 'sale-order',
                    },
                    {
                        name: 'method',
                        in: 'path',
                        required: true,
                        schema: { type: 'string' },
                        example: 'set_status',
                    },
                ],
                requestBody: {
                    description: 'Array arguments hoặc object sẽ được truyền trực tiếp vào method',
                    content: {
                        'application/json': {
                            schema: {
                                oneOf: [
                                    { type: 'array', example: [123, 50] },
                                    { type: 'object' },
                                ],
                            },
                        },
                    },
                },
                responses: {
                    200: {
                        description: 'Kết quả thực thi',
                        content: {
                            'application/json': {
                                schema: {
                                    oneOf: [
                                        { $ref: '#/components/schemas/ApiResponse' },
                                        { $ref: '#/components/schemas/V1LegacyOkResult' },
                                        { $ref: '#/components/schemas/V1LegacyError' },
                                    ],
                                },
                            },
                        },
                    },
                    401: { description: 'Chưa xác thực' },
                },
            },
        },
    },
};

module.exports = spec;
