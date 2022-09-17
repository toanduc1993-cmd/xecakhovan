class AppError extends Error {}
class AccessError extends AppError {}

module.exports = {
    AccessError,
    AppError
}