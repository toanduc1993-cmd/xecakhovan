class AppError extends Error {}
class AccessError extends AppError {}
class UserError extends AppError{}

module.exports = {
    AccessError,
    AppError,
    UserError,
}