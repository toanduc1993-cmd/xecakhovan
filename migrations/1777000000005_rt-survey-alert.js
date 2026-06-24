/**
 * E-BE-2 · T-BE-2.5 — rt_survey (form động) + rt_survey_answer (kết quả) + rt_alert (cảnh báo).
 * Khớp models/rt.survey.js, rt.survey.answer.js, rt.alert.js. answer.client_uuid unique.
 */
exports.shorthands = undefined;

exports.up = (pgm) => {
    const now = pgm.func('now()');

    pgm.createTable('rt_survey', {
        id: 'id',
        name: { type: 'varchar(250)', notNull: true },
        active: { type: 'boolean', notNull: true, default: true },
        fields: { type: 'jsonb' },
        meta: { type: 'jsonb' },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });

    pgm.createTable('rt_survey_answer', {
        id: 'id',
        client_uuid: { type: 'varchar(250)', notNull: true, unique: true },
        survey: { type: 'integer', notNull: true, references: 'rt_survey' },
        saleman: { type: 'integer', notNull: true, references: 'account' },
        customer: { type: 'integer', references: 'wh_customer' },
        visit: { type: 'integer', references: 'rt_visit', onDelete: 'SET NULL' },
        answers: { type: 'jsonb' },
        photos: { type: 'jsonb' },
        market_stock: { type: 'jsonb' },
        competitor: { type: 'jsonb' },
        status: { type: 'integer', notNull: true, default: 0 },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_survey_answer', 'survey');
    pgm.createIndex('rt_survey_answer', 'visit');

    pgm.createTable('rt_alert', {
        id: 'id',
        saleman: { type: 'integer', references: 'account' },
        type: { type: 'varchar(50)', notNull: true },
        info: { type: 'jsonb' },
        at: { type: 'timestamptz' },
        resolved: { type: 'boolean', notNull: true, default: false },
        created_at: { type: 'timestamptz', notNull: true, default: now },
        updated_at: { type: 'timestamptz', notNull: true, default: now },
    });
    pgm.createIndex('rt_alert', ['saleman', 'resolved']);
};

exports.down = (pgm) => {
    pgm.dropTable('rt_alert');
    pgm.dropTable('rt_survey_answer');
    pgm.dropTable('rt_survey');
};
