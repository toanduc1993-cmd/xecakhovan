const tinh = require('./locations/tinh.json')
const huyen = require('./locations/huyen.json')
const xa = require('./locations/xa.json')

async function run(model){
    //clear first
    await model.remove([['country', '=', 'vnm'], ['id', '>', 1]], {});
    let map_tinh = {};
    let map_huyen = {};
    for(let t of tinh){
        t.country = "vnm";
        let _tinh = await model.write(t);
        map_tinh[t.code] = _tinh.id;
    }
    for(let h of huyen){
        h.country = "vnm";
        h.parent = map_tinh[h.parent];
        let _huyen = await model.write(h);
        map_huyen[h.code] = _huyen.id;
    }
    for(let x of xa){
        x.country = "vnm";
        x.parent = map_huyen[x.parent];
        await model.write(x);
    }
    return true;
}

module.exports = {
    run
}