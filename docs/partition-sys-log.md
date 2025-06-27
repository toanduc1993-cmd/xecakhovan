```sql
BEGIN;

ALTER TABLE sys_log RENAME TO sys_log_pre_2025;

CREATE TABLE sys_log (
    id bigserial NOT NULL,
    username VARCHAR(250) NOT NULL,
    category VARCHAR(250),
    action VARCHAR(250) NOT NULL,
    objectid integer,
    info JSON,
    updated_at timestamptz NOT NULL DEFAULT NOW(),
    created_at timestamptz NOT NULL DEFAULT NOW(),
    PRIMARY KEY (id, created_at)
)PARTITION BY RANGE (created_at);

CREATE INDEX idx_sys_log_date ON sys_log(created_at, objectid);
CREATE INDEX idx_sys_log_category ON sys_log(category);
CREATE INDEX idx_sys_log_category_gin ON sys_log USING gin (category gin_trgm_ops);


CREATE TABLE sys_log_202506 PARTITION OF sys_log FOR VALUES FROM ('2025-01-01') TO ('2025-07-01');
--move data to new table.
WITH moved_rows AS (
    DELETE FROM sys_log_pre_2025 l WHERE created_at >= '2025-01-01' RETURNING l.*
)
INSERT INTO sys_log_202506
SELECT * FROM moved_rows;

ALTER TABLE sys_log_pre_2025 ADD CONSTRAINT sys_log_pre_2025 CHECK (created_at < '2025-01-01');
ALTER TABLE sys_log_pre_2025 DROP CONSTRAINT sys_log_pkey;
ALTER TABLE sys_log ATTACH PARTITION sys_log_pre_2025 FOR VALUES FROM (MINVALUE) TO ('2025-01-01');

CREATE TABLE sys_log_202512 PARTITION OF sys_log FOR VALUES FROM ('2025-07-01') TO ('2026-01-01');

COMMIT;

```

```sql
--max table for test database
CREATE TABLE sys_log_max PARTITION OF sys_log FOR VALUES FROM ('2026-01-01') TO (MAXVALUE);
```


```sql
SELECT partman.create_parent(
    p_parent_table => 'public.sys_log',
    p_control => 'created_at',
    p_interval => '6 months',
    p_premake => 4
);
```