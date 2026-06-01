/**
 * E-BE-2 · T-BE-2.3 — rt_attendance (chấm công/nghỉ) + rt_track (GPS theo thời gian).
 * Khớp models/rt.attendance.js, rt.track.js. rt_track.id bigserial; index (saleman, at).
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('rt_attendance', {
        id: 'id',
        client_uuid: { type: 'varchar(250)', notNull: true, unique: true },
        saleman: { type: 'integer', notNull: true, references: 'account' },
        type: { type: 'varchar(50)', notNull: true, default: 'shift' },
        check_in_at: { type: 'timestamptz' },
        check_in_lat: { type: 'double precision' },
        check_in_lng: { type: 'double precision' },
        check_in_photo: { type: 'varchar(250)' },
        check_out_at: { type: 'timestamptz' },
        check_out_lat: { type: 'double precision' },
        check_out_lng: { type: 'double precision' },
        worked_minutes: { type: 'integer' },
        leave_type: { type: 'varchar(50)' },
        leave_from: { type: 'timestamptz' },
        leave_to: { type: 'timestamptz' },
        reason: { type: 'varchar(1250)' },
        status: { type: 'integer', notNull: true, default: 0 },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_attendance', ['saleman', 'check_in_at']);

    pgm.createTable('rt_track', {
        id: { type: 'bigserial', primaryKey: true },
        saleman: { type: 'integer', notNull: true, references: 'account' },
        lat: { type: 'double precision', notNull: true },
        lng: { type: 'double precision', notNull: true },
        at: { type: 'timestamptz', notNull: true },
        acc: { type: 'double precision' },
        speed: { type: 'double precision' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_track', ['saleman', 'at']);
};

exports.down = (pgm) => {
    pgm.dropTable('rt_track');
    pgm.dropTable('rt_attendance');
};
