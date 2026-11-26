const moment = require('moment');
const modulePath = require('../core/lib/module-path'); // "transport" → modules/transport; "@scope/tên" → gói npm
const config = require('../config'),
    logger = require('template-core/services/logger'),
    DB = require('../core/db');

const Auth = require('../core/auth');
logger.init(config.log);
let app = {
    config: config,
    getContext: function(){
        return {user: {
            username: 'script',
            admin: true
        }}
    }
};
const user = {
    command: 'admin',
    desc: 'Them admin user',
    builder: (yargs) => yargs
        .option('username', {
            alias: 'u',
            desc: 'Username',
            type: 'string'
        })
        .option('password', {
            alias: 'p',
            desc: 'Password',
            type: 'string',
            default: '1'
        }),
    handler: async (argv) => {
        argv._handled = true
        try {
            const path = require('path'), fs = require('fs');
            let modules = ['system'];
            for (let module of modules) {
                let _path = modulePath.resolve(module);
                let _module = require(_path)
                if (_module.models) {
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }

                }
            }
            let account = app.db.getModel("user");
            let u = await account.write({
                username: argv.username,
                admin: true,
                name: argv.username,
                password: argv.password,
                email: `${argv.username}@webtemplate`,
                active: true,
                is_external: false
            }, { create_admin: true })
            console.log("user added", u);
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

/** Mật khẩu ngẫu nhiên 16 ký tự, đủ chữ hoa/thường/số/ký tự đặc biệt (qua chính sách mật khẩu mặc định). */
function randomPassword(){
    const crypto = require('crypto');
    const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '!@#$%^&*-_=+'];
    const all = sets.join('');
    const pick = s => s[crypto.randomInt(s.length)];
    const chars = sets.map(pick);
    while (chars.length < 16) chars.push(pick(all));
    for (let i = chars.length - 1; i > 0; i--){
        const j = crypto.randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join('');
}

const passwd = {
    command: 'passwd',
    desc: 'Đặt lại mật khẩu user (mở khoá đăng nhập sai, huỷ refresh token API)',
    builder: (yargs) => yargs
        .option('username', {alias: 'u', desc: 'Username', type: 'string', demandOption: true})
        .option('password', {alias: 'p', desc: 'Mật khẩu mới (bỏ trống = tự sinh ngẫu nhiên, in ra 1 lần)', type: 'string'})
        .option('force-change', {desc: 'Bắt đổi mật khẩu ở lần đăng nhập tới', type: 'boolean', default: false})
        .option('keep-sessions', {desc: 'Không huỷ refresh token API (app/thiết bị vẫn đăng nhập)', type: 'boolean', default: false})
        .example('$0 passwd -u taixe.sn01', 'tự sinh mật khẩu mới')
        .example('$0 passwd -u admin -p "MatKhauMoi@2026" --force-change', 'đặt mật khẩu cho trước, bắt đổi lần sau'),
    handler: async (argv) => {
        argv._handled = true;
        try {
            const path = require('path');
            const _path = path.join('../modules', 'system');
            for (const file of require(_path).models){
                app.db.register(file, require(path.join(_path, 'models', file)));
            }
            const username = String(argv.username).trim();
            // Không dùng findForAuth (chỉ lấy user active): reset được cả tài khoản đang bị khoá/tắt.
            const found = (await app.db.pool.query('SELECT id, username, active FROM account WHERE username = $1', [username])).rows[0];
            if (!found){
                console.error(`Không có user "${username}"`);
                process.exit(1);
            }
            const generated = !argv.password;
            const password = argv.password || randomPassword();
            // user.write: kiểm tra chính sách mật khẩu (sys.password.policy.*) + băm argon2.
            await app.db.getModel('user').write({id: found.id, password, login_failure_count: 0,
                force_change_password: Boolean(argv['force-change'])});

            let revoked = 0;
            if (!argv['keep-sessions'] && app.db.redis){
                // Refresh token API lưu theo refresh_token:<userId>:<device> (modules/api/authentication.js).
                let cursor = '0';
                do {
                    const [next, keys] = await app.db.redis.scan(cursor, 'MATCH', `refresh_token:${found.id}:*`, 'COUNT', 200);
                    cursor = next;
                    if (keys.length) revoked += await app.db.redis.del(...keys);
                } while (cursor !== '0');
            }
            console.log(`Đã đặt lại mật khẩu cho ${found.username} (id ${found.id})${found.active ? '' : ' — LƯU Ý: tài khoản đang TẮT (active=false)'}`);
            if (generated) console.log(`Mật khẩu mới: ${password}`);
            console.log(argv['keep-sessions'] ? 'Giữ nguyên phiên API.' : `Đã huỷ ${revoked} phiên API (refresh token) — app phải đăng nhập lại.`);
            if (argv['force-change']) console.log('Người dùng phải đổi mật khẩu ở lần đăng nhập tới.');
        } catch (e) {
            console.error('Lỗi:', e.message);
            process.exit(1);
        }
        process.exit(0);
    }
};

const database = {
    command: 'db',
    desc: 'Quan ly database',
    builder: yargs => {
        yargs.option('action', { type: 'string', alias: 'a', default: 'sync' })
            .option('model', { type: 'string', alias: 'm' })
            .option('module', { type: 'string', alias: 'M', desc: 'Sync/Init all models in a module' })
            .option('sync', { type: 'boolean', desc: 'Update datatable' })
            .option('init', { type: 'boolean', desc: 'Drop and create table' })
            .option('drop', { type: 'boolean', desc: 'Drop all table' })
            .option('dryrun', { type: 'boolean', desc: 'Xem trước model nào đổi gì, có mất dữ liệu không. Không ghi DB.' })
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            //load model in modules.
            const path = require('path'), fs = require('fs');
            let modules = app.config.modules;
            let models = [];
            if (argv.model) {
                models.push(argv.model);
            }

            for (let module of modules) {
                let _path = modulePath.resolve(module);
                let _module = require(_path)
                if (_module.models) {
                    if (argv.module && modulePath.matches(module, argv.module)) {
                        models = _module.models;
                    }
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }

                }
            }
            if (argv.sync) {
                argv.action = "sync";
            } else if (argv.init) {
                argv.action = "init";
            } else if (argv.drop) {
                argv.action = "drop";
            }
            let remains = argv._.slice(1);
            if (argv.dryrun) {
                //action mặc định là sync -> `db --dryrun` chạy y hệt `db --sync --dryrun`.
                //Đặt lại tường minh để đổi default sau này không âm thầm làm hỏng dạng ngắn.
                if (!argv.init && !argv.drop) { argv.action = 'sync'; }
                if (argv.action != 'sync') {
                    console.error("--dryrun chỉ dùng với --sync");
                    process.exit(2);
                }
                app.db.dryrun = true;
                console.log('DRY-RUN: thay đổi bảng/cột sẽ thực hiện, KHÔNG ghi vào database.\n');
            }
            switch (argv.action) {
                case "sync":
                    models = models.concat(remains);
                    if (models.length) {
                        for (let m of models) {
                            let _model = app.db.getModel(m);
                            if (app.db.dryrun_skip(_model)) { continue; }
                            await _model.sync();
                            if (!argv.dryrun) { console.log('Sync', m, 'OK'); }
                        }
                    } else {
                        await app.db.sync();
                    }
                    if (argv.dryrun) {
                        let loss = app.db.dryrun_loss || 0;
                        console.log(loss
                            ? `\n${loss} lệnh MẤT DỮ LIỆU. Sao lưu trước khi chạy thật.`
                            : '\nKhông có lệnh nào làm mất dữ liệu.');
                        process.exit(loss ? 1 : 0);
                    }
                    break;
                case "init-all":
                    await app.db.initialize();
                    break;
                case "init":
                    models = models.concat(remains);
                    if (models.length) {
                        let r = models.slice().reverse();
                        for (let m of r) {
                            await app.db.getModel(m)._drop();
                        }
                        for (let m of models) {
                            await app.db.getModel(m).init();
                        }
                    }
                    break;
                case "drop":
                    await app.db.drop();
                    break;
                case "insert-vn-province":
                    const script = require('./insert_location');
                    const address = app.db.getModel("res.address");
                    await script.run(address.entities);
                    break;
                case "build-category-tree":
                    const category = app.db.getModel('product.category.tree');
                    await category.update_all();
                    console.log('done');
                    break;
                case "test":
                    const _address = app.db.getModel("res.address");
                    let rs = await _address.write({
                        id: 0,
                        country: "vnm",
                        province: "",
                        district: "",
                        ward: "",
                        line1: "Không có",
                        province_id: 0,
                        district_id: 0,
                        ward_id: 0,
                        _insert: true
                    });
                    console.log(rs);
                    break;
            }
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const install = {
    command: 'install',
    desc: 'Install module',
    builder: yargs => {
        yargs.option('module', { type: 'string', alias: 'M', desc: 'module id' })
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            //load model in modules.
            const path = require('path'), fs = require('fs');
            let modules = app.config.modules;
            let models = [];
            if (argv.model) {
                models.push(argv.model);
            }
            let _modules = {};
            for (let module of modules) {
                let _path = modulePath.resolve(module);
                let _module = require(_path)
                _modules[modulePath.moduleName(module)] = _module;
                if (_module.models) {
                    if (argv.module && modulePath.matches(module, argv.module)) {
                        models = _module.models;
                    }
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }

                }
            }
            let remains = argv._.slice(1);
            for (let module of remains) {
                if (_modules[modulePath.moduleName(module)] && _modules[modulePath.moduleName(module)].install) {
                    console.log("============= Installing", module, "=================");
                    await _modules[modulePath.moduleName(module)].install(app.db);
                    console.log("OK")
                }
            }
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const btcom = {
    command: 'btcom <cmd>',
    desc: 'BTCOM v3 utils',
    builder: yargs => {
        yargs.positional('cmd', {
            choices: ['issue'],
            type: 'string',
            describe: 'Command'
        })
        .option('inventory-id', { type: 'number', alias: 'i', decs: 'Inventory id' })
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            //load model in modules.
            const path = require('path'), fs = require('fs');
            let modules = app.config.modules;
            let models = [];
            if (argv.model) {
                models.push(argv.model);
            }
            let _modules = {};
            for (let module of modules) {
                let _path = modulePath.resolve(module);
                let _module = require(_path)
                _modules[modulePath.moduleName(module)] = _module;
                if (_module.models) {
                    if (argv.module && modulePath.matches(module, argv.module)) {
                        models = _module.models;
                    }
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }

                }
            }
            const BtcomV3 = require("../services/btcom_v3");
            const btcomv3 = new BtcomV3(app.config.btcom_v3);;
            const V3_DA_XUAT_KHO = 14;
            const V3_DA_NHAN_HANG = 18;
            const db = app.db;
            switch (argv.cmd) {
                case 'issue':
                    const Inv = db.getModel('wh.inventory', { user: { username: 'system', admin: true } });
                    let inv = await Inv.findById(argv['inventory-id']);
                    if (inv.status == Inv.statuses.SHIPPED.id ||
                        inv.status == Inv.statuses.COMPLETED.id
                    ) {
                        const InvLine = db.getModel("wh.inventory.line");
                        //xuat tra hang
                        const Setting = db.getModel("res.setting");
                        const owner = await Setting.readInt("btcom.v3.owner", 0);
                        if (inv.owner == owner) {
                            let lines = await InvLine.search([
                                ['inventory', '=', inv.id],
                                '|', ['status', '=', InvLine.statuses.SHIPPED.id],
                                ['status', '=', InvLine.statuses.RECEIVED.id]
                            ], {
                                includes: ['product'],
                                fields: ['*', 'product.code']
                            });
                            if (inv.type == 23) {
                                if (inv.meta.return_from) {
                                    console.log("Tạo phiếu điều chỉnh");
                                    let oinv = await Inv.findById(inv.meta.return_from);
                                    let res = await btcomv3.modify_receive({
                                        code: oinv.meta.btcom_v3_receive_code,
                                        ref: inv.code,
                                        notes: inv.notes,
                                        destination: inv.destination,
                                        issue_date: lines[0].ship_date,
                                        items: lines.map(l => {
                                            return {
                                                product_code: l.product_code,
                                                price: l.price,
                                                quantity: l.qty_base
                                            }
                                        }),
                                        meta: {
                                            user: 'lilog'
                                        }
                                    })
                                    console.log(res.ok ? "OK": "Failed", res.message);
                                    if (res.ok) {
                                        if (!inv.meta) {
                                            inv.meta = {};
                                        }
                                        await Inv._write({
                                            id: inv.id,
                                            meta: Object.assign(inv.meta, { btcom_v3_code: res.code })
                                        })
                                    } else {
                                        db.log('system', 'Push v3.btcom Error', 'v3.btcom.error', res, inv.id);
                                    }
                                }
                            } else {
                                //chi lay duoc chu hang cuoi cung ma thoi.
                                let destination_code = 'TONGKHOAO';
                                let destination = null;
                                let status = V3_DA_XUAT_KHO;
                                if (inv.operation == Inv.operations.INTERNAL.id) {
                                    destination = inv.destination;
                                    destination_code = null;
                                } else if (inv.meta && inv.meta.received_owner) {
                                    //day la truong hop doi chu hang.
                                    const Storer = db.getModel("wh.storer", { user: { username: 'system', admin: true } });
                                    const Owner = await Storer.findById(inv.meta.received_owner);
                                    destination_code = 'KHOAO_' + Owner.code;
                                    status = V3_DA_NHAN_HANG;
                                }
                                console.log("Tạo phiếu xuất", inv.code)
                                /**
                                 * Notes: truong hợp đổi chủ hàng thì trạng thái phiếu cần là đã nhận
                                 * trường hợp xuất điều chuyển bt thì trạng thái là đã xuất kho hàng đi đường.
                                 * trường hợp điều chuyển bình thường thì kho truyền cả kho đích và bên v3 sẽ lấy map
                                 */
                                let res = await btcomv3.create_issue({
                                    ref: inv.code,
                                    notes: inv.code + " " + (inv.notes || ''),
                                    source: inv.source,
                                    destination,
                                    destination_code,
                                    status,
                                    issue_date: lines[0].ship_date,
                                    items: lines.map(l => {
                                        return {
                                            product_code: l.product_code,
                                            price: l.price,
                                            quantity: l.qty_base
                                        }
                                    }),
                                    meta: {
                                        user: 'lilog'
                                    }
                                })
                                console.log(res.ok ? "OK": "Failed", res.message);
                                if (res.ok) {
                                    if (!inv.meta) {
                                        inv.meta = {};
                                    }
                                    await Inv._write({
                                        id: inv.id,
                                        meta: Object.assign(inv.meta, { btcom_v3_code: res.code })
                                    })
                                } else {
                                    db.log('system', 'Push v3.btcom Error', 'v3.btcom.error', res, inv.id);
                                }
                            }
                        }
                    }
                    break;
            }

        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

const nhanhvn = {
    command: 'nhanhvn',
    desc: 'NhanhVN utils',
    builder: yargs => {
        yargs.option('address', { type: 'boolean'})
        .option('provider', {type: 'string'})
        .option('dir', {type: 'string'})
        .option('map-address', { type: 'boolean'})
            
    },
    handler: async (argv) => {
        argv._handled = true
        try {
            //load model in modules.
            const path = require('path'), fs = require('fs');
            let modules = app.config.modules;
            for (let module of modules) {
                let _path = modulePath.resolve(module);
                let _module = require(_path)
                if (_module.models) {
                    for (let file of _module.models) {
                        let _model = require(path.join(_path, 'models', file));
                        app.db.register(file, _model);
                    }

                }
            }
            let remains = argv._.slice(1);
            if (argv.address){
                //dong bo address.
                const ServiceProvider = app.db.getModel('sys.service.provider');
                let client = await ServiceProvider.get_provider(argv.provider);
                //CITY/DISTRICT/WARD
                const cities = await client.get_location({type: 'CITY'});
                const fs = require('fs');
                fs.writeFileSync(path.join(argv.dir, 'nhanhvn-city.json'), JSON.stringify(cities));
                let districts = [];
                for(let city of cities){
                    const district = await client.get_location({type: 'DISTRICT', parentId: city.id});
                    districts = districts.concat(district);
                }
                fs.writeFileSync(path.join(argv.dir, 'nhanhvn-districts.json'), JSON.stringify(districts));
                let wards = [];
                for(let d of districts){
                    const ward = await client.get_location({type: 'WARD', parentId: d.id});
                    wards = wards.concat(ward);
                }
                fs.writeFileSync(path.join(argv.dir,'nhanhvn-ward.json'), JSON.stringify(wards));
            }
            if (argv.mapAddress){
                const nhanh_city = require(path.join(argv.dir,'nhanhvn-city.json'));
                const nhanh_district = require(path.join(argv.dir,'nhanhvn-districts.json'));
                const nhanh_ward = require(path.join(argv.dir,'nhanhvn-ward.json'));

                const AddressEntity = app.db.getModel('res.address.entity');
                const ll_city = await AddressEntity.search([['parent', '=', 'NULL']]);
                const ll_all = await AddressEntity.search([['country', '=', 'vnm']]);
                const map_city_name = {
                    'Hoà Bình': 'Hòa Bình',
                    'Bắc Kạn': 'Bắc Cạn',
                    'Đắk Nông': 'Đắc Nông'
                }
                let not_found = 0;
                for(let city of ll_city){
                    if (city.name == 'Không có') continue;
                    if (map_city_name[city.name]){
                        city.name = map_city_name[city.name];
                    }
                    let c = nhanh_city.find(i => i.name == city.name);
                    if (c){
                        city.nhanh_id = c.id;
                        c.lilog_id = city.id;
                    }else{
                        not_found++;
                        console.log("no city found", city);
                    }
                }
                if (not_found > 0){
                    return;
                }
                function nfd(str){
                    return str.normalize("NFD").replace(/[\u0300-\u036f\s]/g, "").toLowerCase();
                }
                const dmap = {
                    'Thành Phố Từ Sơn': 'Thị xã Từ Sơn',
                    'Thị Xã Hoài Nhơn': 'Huyện Hoài Nhơn',
                    'Thị Xã Chơn Thành': 'Huyện Chơn Thành',
                    'Huyện Phú Quý': 'Huyện Phú Quí',
                    'Huyện Quảng Uyên': 'Huyện Quảng Hòa',
                    'Huyện Thông Nông': 'Huyện Hà Quảng',
                    'Huyện Trà Lĩnh': 'Huyện Quảng Hòa', //trà lĩnh đã giải thể.
                    'Huyện Phục Hòa': 'Huyện Quảng Hòa',
                    "Huyện Ia H'Drai": "Huyện Ia H' Drai",
                    "Thị xã Đông Hòa": "Huyện Đông Hòa",
                    "Huyện Tây Trà": "Huyện Trà Bồng",
                    "Thành Phố Phổ Yên": "Thị xã Phổ Yên",
                    "Thị xã Nghi Sơn": "Huyện Tĩnh Gia",
                    "Huyện Vũng Liêm": "Huyện  Vũng Liêm",
                    "Huyện Krông Pắk": "Huyện Krông Pắc",
                    "Huyện Cư Mgar": "Huyện Cư M'gar",
                }
                //Huyện Kỳ Sơn => về nghệ an
                for(let district of nhanh_district){
                    if ([920].includes(district.id)){
                        continue;
                    }
                    //tim lilog_id.
                    const city = nhanh_city.find(i => i.id == district.cityLocationId);
                    if (district.name.includes('Huyện đảo')){
                        district.name = district.name.replace('Huyện đảo', 'Huyện');
                    }
                    let ll_districts = ll_all.find(i => i.parent == city.lilog_id && i.name.toLowerCase() == district.name.toLowerCase());
                    if (!ll_districts){
                        if (dmap[district.name]){
                            district.name = dmap[district.name];
                        }
                        ll_districts = ll_all.find(i => i.parent == city.lilog_id && nfd(i.name) == nfd(district.name));
                    }
                    if (!ll_districts){
                        district.name = district.name.replace('Quý', 'Quí')
                                                     .replace('Thị Xã', 'Huyện')
                        ll_districts = ll_all.find(i => i.parent == city.lilog_id && nfd(i.name) == nfd(district.name));
                    }
                    if (ll_districts){
                        district.lilog_id = ll_districts.id;
                    }else{
                        not_found++;
                        console.log("not found", district.name, district.id, city.lilog_id, not_found)
                    }
                }
                if (not_found > 0){
                    return;
                }
                const wmap = {
                    'Phường 1': 'Phường I',
                    'Phường 3': 'Phường III',
                    'Phường 4': 'Phường IV',
                    'Phường 5': 'Phường V',
                    'Phường 7': 'Phường VII',
                    'Xã Thụy Phú': 'Xã Nam Tiến'
                }
                const Map = app.db.getModel('nhanhvn.location');
                for(let ward of nhanh_ward){
                    if ([2462].includes(ward.id)){
                        continue;
                    }
                    const district = nhanh_district.find(i => i.id == ward.districtId);
                    let ll_ward = ll_all.find(i => i.parent == district.lilog_id && nfd(i.name) == nfd(ward.name));
                    if (!ll_ward){
                        if (wmap[ward.name]){
                            ward.name = wmap[ward.name];
                        }
                        ll_ward = ll_all.find(i => i.parent == district.lilog_id && nfd(i.name) == nfd(ward.name));
                    }
                    if (ll_ward){
                        ward.lilog_id = ll_ward.id;
                        await Map.write({
                            id: ward.id,
                            lilog_entity_id: ward.lilog_id
                        });
                    }else{
                        not_found++;
                        wmap[ward.name] = '';
                        const city = nhanh_city.find(i => i.id == district.cityLocationId);
                        //console.log('Not found', ward.name, ward.id, district.lilog_id, not_found, district.name, city.name)
                    }
                }
                //console.log(nhanh_city);
            }
        } catch (e) {
            console.error(e);
            process.exit(1);
        }
        process.exit(0);
    }
}

async function init() {
    try {
        app.auth = new Auth(app, app.config.security);
        app.log = require('template-core/services/logger');
        app.log.init({
            path: "console",
            rotate: false,
            //One of 'fatal', 'error', 'warn', 'info', 'debug', 'trace' or 'silent'.
            //--dryrun in kết quả ra stdout, log debug sẽ lấn át -> hạ mức. Phải quyết ở đây
            //vì logger dựng trước khi yargs đọc tham số, và mức nằm trong pino không đổi được sau.
            level: process.argv.includes('--dryrun') ? 'warn' : 'debug',
        });
        app.logger = app.log.getLogger('app');
        let db = new DB(app);
        await db.connect(app.config.database);
        app.db = db;

        const argv = await require('yargs')
            .command(user)
            .command(passwd)
            .command(database)
            .command(install)
            .command(btcom)
            .command(nhanhvn)
            .help()
            .wrap(null)
            .argv

        if (!argv._handled) { console.log("Nothing processed"); }

        //await db.disconnect();
    } catch (e) {
        throw e;
    }
    return "ok";
}

init();