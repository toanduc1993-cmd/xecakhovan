/**
 * Initial migration — marks the baseline for schema tracking.
 * Existing schema was created via the legacy scripts/setup.js auto-sync mechanism.
 * Future schema changes MUST go through migration files in this directory.
 *
 * Convention:
 *   npm run migrate:create -- --name <description>
 *   Edit the generated file, then:
 *   npm run migrate
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    // Baseline — schema already exists from auto-sync.
    // This migration just registers the starting point in pgmigrations table.
};

exports.down = (pgm) => {
    // No-op: we do not drop the baseline schema via migration.
};
