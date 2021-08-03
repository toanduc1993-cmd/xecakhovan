const {Pool, Client} = require('pg');


async function pause(time){
    return new Promise((resolve) => {
        setTimeout(() => {
            resolve();
        }, time);
    })
}

async function run(){
    let pool = new Pool({
        user: 'quantv',
        host: '/var/run/postgresql',
        database: 'lilog',
    });


    let client1 = await pool.connect();
    let client2 = await pool.connect();

    await client1.query("BEGIN");
    await client2.query("BEGIN");

    async function subrun(client, id, time){
        try {
            let sql = "UPDATE tmp_test SET val=val-2 WHERE id=1 RETURNING val";
            console.log("query", id);
            let rs1 = await client.query(sql);
            console.log("query result", id)
            console.log(rs1.rows);
            if (rs1.rows[0].val < 0) {
                throw new Error('Invalid client' + id);
            }
            console.log('pause', id);
            await pause(time);
            await client.query("COMMIT");
            console.log('committed', id);    
        } catch (error) {
            console.log('rollback', id);
            await client.query("ROLLBACK");
        }
    }
    try {
        subrun(client1, "1", 900);
        subrun(client2, "2", 2);
    } catch (error) {
        console.log(error);
    }
}

run();