const {Model} = require('./base');

class Session extends Model{
    constructor(db){
        super("session", {
        }, db.pool)
    }
    async init(){
        await this.pool.query(`CREATE TABLE "session" (
"sid" varchar NOT NULL COLLATE "default",
    "sess" json NOT NULL,
    "expire" timestamp(6) NOT NULL
)
WITH (OIDS=FALSE);

ALTER TABLE "session" ADD CONSTRAINT "session_pkey" PRIMARY KEY ("sid") NOT DEFERRABLE INITIALLY IMMEDIATE;

CREATE INDEX "IDX_session_expire" ON "session" ("expire");`);
    }
    async sync(){
        return;
    }
}

module.exports = Session;



  