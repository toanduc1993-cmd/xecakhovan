/**
 * Seed bộ dữ liệu TEST cho DMS đi tuyến: 3 Tuyến + 24 Điểm bán (KH) lấy từ dữ liệu DMS cũ (Phú Thọ).
 * - CHỈ tạo Tuyến (rt_route) + Điểm bán trong tuyến (rt_route_line); KH lưu vào wh_customer.
 * - KHÔNG gán CVKD — bạn gán sau ở màn "Phân công" (việc gán sẽ tự chạy bridge sang App).
 * - Idempotent: chạy lại không tạo trùng (KH theo code, tuyến theo code, line theo route+customer).
 * - Dữ liệu nhúng sẵn trong script (chỉ các cột cần: code/name/address_raw/contact_number).
 *
 * Chạy trên LAB (có DB + config):
 *   node scripts/seed_dms_test_routes.js            # tạo/bổ sung
 *   node scripts/seed_dms_test_routes.js --reset    # xoá 3 tuyến seed (KH giữ nguyên) rồi tạo lại
 */
const config = require('../config');
const DB = require('template-core/db');
const Auth = require('template-core/auth');
const logger = require('template-core/services/logger');

const SYS = { user: { username: 'system', admin: true } };
const FREQ = 'F4';        // tần suất mặc định
const WEEKDAYS = [];      // [] = mọi ngày (App hiển thị tuyến mọi ngày test)

const DATA = [
    {
        "route_code": "LAMTHAO",
        "route_name": "Tuyến Lâm Thao",
        "area": "Lam Thao",
        "customers": [
            {
                "code": "10039933",
                "name": "Oanh Việt",
                "address_raw": "Cổng chợ cao mại thị trấn lâm thao, Lâm Thao, Phú Thọ",
                "contact_number": "0357218822"
            },
            {
                "code": "10039941",
                "name": "LONG HUONG",
                "address_raw": "KHU 14 TU XA TU XA HUYEN LAM THAO TINH PHU THO",
                "contact_number": "0974953165"
            },
            {
                "code": "10040110",
                "name": "hoan hằng",
                "address_raw": "KHU H76 LAM THAO HUYEN LAM THAO TINH PHU THO",
                "contact_number": "0978079036"
            },
            {
                "code": "10040485",
                "name": "Phạm Ngọc Biên (TH Biên Liên)",
                "address_raw": "-KHU 13-TIEN KIEN-HUYEN LAM THAO-TINH PHU THO",
                "contact_number": "0943260269"
            },
            {
                "code": "10203530",
                "name": "Thành hiền",
                "address_raw": "K6, Chu Hóa, Xã Lâm Thao, Phú Thọ",
                "contact_number": "0359128618"
            },
            {
                "code": "10213111",
                "name": "ĐỊNH TÂM",
                "address_raw": "Phòng giao dịch BIDV Lâm Thao, Lâm Thao, Phú Thọ",
                "contact_number": "0978821996"
            },
            {
                "code": "10221119",
                "name": "Thanh Hải",
                "address_raw": "khu thuy nhat LAM THAO HUYEN LAM THAO TINH PHU THO",
                "contact_number": "0987878593"
            },
            {
                "code": "10301453",
                "name": "Trinh store 2",
                "address_raw": "Cổng chợ cao mại Lâm Thao, Phú Thọ",
                "contact_number": "0962478333"
            }
        ]
    },
    {
        "route_code": "VIETTRI",
        "route_name": "Tuyến Việt Trì",
        "area": "Viet Tri",
        "customers": [
            {
                "code": "10040246",
                "name": "HƯƠNG CỐM",
                "address_raw": "35-DAI NAI-NONG TRANG-THANH PHO VIET TRI-TINH PHU THO",
                "contact_number": "0965899244"
            },
            {
                "code": "10073146",
                "name": "ĐÔNG GIANG",
                "address_raw": "TRUNG PHƯƠNG MINH PHUONG THANH PHO VIET TRI TINH PHU THO",
                "contact_number": "0366255855"
            },
            {
                "code": "10332769",
                "name": "Quyền hường",
                "address_raw": "nguyễn tất thành THANH MIEU THANH PHO VIET TRI TINH PHU THO",
                "contact_number": "0915345333"
            },
            {
                "code": "10335336",
                "name": "Hoàng Thủy",
                "address_raw": "2 Nguyễn Du, Việt Trì, Phú Thọ",
                "contact_number": "0387749543"
            },
            {
                "code": "10344315",
                "name": "Hang Anh",
                "address_raw": "KĐT Minh Phương MINH PHUONG THANH PHO VIET TRI TINH PHU THO",
                "contact_number": "0983082136"
            },
            {
                "code": "10353906",
                "name": "THỊNH QUYÊN",
                "address_raw": "Tố 36 A Đường Hoàng Hoa Thám MINH NONG THANH PHO VIET TRI TINH PHU THO",
                "contact_number": "0363136869"
            },
            {
                "code": "10378592",
                "name": "CHỊ HỒNG",
                "address_raw": "KHU 10 HUNG LO THANH PHO VIET TRI TINH PHU THO",
                "contact_number": "0983282425"
            },
            {
                "code": "10384489",
                "name": "Huyền Anh",
                "address_raw": "Trường mầm non Minh Tân, Việt Trì, Phú Thọ",
                "contact_number": "0989449178"
            }
        ]
    },
    {
        "route_code": "TAMNONG",
        "route_name": "Tuyến Tam Nông",
        "area": "Tam Nong",
        "customers": [
            {
                "code": "10040344",
                "name": "THẢO ĐỊNH",
                "address_raw": "Quầy thuốc Chị Hoa, Tam Nông, Phú Thọ",
                "contact_number": "0978605038"
            },
            {
                "code": "10040345",
                "name": "LIEU KHUYEN",
                "address_raw": "Quầy thuốc Chị Hoa, Tam Nông, Phú Thọ",
                "contact_number": "0376702929"
            },
            {
                "code": "10040346",
                "name": "THANH TOAN",
                "address_raw": "Quầy thuốc Chị Hoa, Tam Nông, Phú Thọ",
                "contact_number": "0963521756"
            },
            {
                "code": "10327299",
                "name": "Huyên Nam",
                "address_raw": "Quầy thuốc Thanh Bình - Khu 14 Cổ Tiết - Huyện Tam Nông - Phú Thọ, Vạn Xuân, Phú Thọ",
                "contact_number": "0325821211"
            },
            {
                "code": "GT.BTNET1.PTH.01",
                "name": "SHOP NGỌC HẠNH",
                "address_raw": "Xã Cổ Tiết, Huyện Tam Nông, Phú Thọ",
                "contact_number": "0364586537"
            },
            {
                "code": "GT.BTNET1.PTH.02",
                "name": "SHOP SANG BÌNH",
                "address_raw": "Xã Tứ Mỹ, Huyện Tam Nông, Phú Thọ",
                "contact_number": "0942241634"
            },
            {
                "code": "KH018583",
                "name": "Quý Bảy",
                "address_raw": "Chợ Hưng Hóa, Xã Tam Nông, Phú Thọ",
                "contact_number": "0372068133"
            },
            {
                "code": "KH019161",
                "name": "Chị Hoàn - Tam Nông",
                "address_raw": "Khu 23 Vạn Xuân, Xã Tam Nông, Phú Thọ",
                "contact_number": "0332851036"
            }
        ]
    }
];

async function main() {
    const app = { config };
    app.auth = new Auth(app, app.config.security);
    app.log = logger;
    app.config.log.path = 'console';
    app.log.init(app.config.log);
    app.logger = app.log.getLogger('seed');
    const db = new DB(app);
    await db.connect(app.config.database);
    app.db = db;

    const Route = db.getModel('rt.route', SYS);
    const Line = db.getModel('rt.route.line', SYS);
    const Customer = db.getModel('wh.customer', SYS);

    const reset = process.argv.includes('--reset');
    if (reset) {
        console.log('=== RESET: xoá tuyến seed (KH giữ nguyên) ===');
        for (const t of DATA) {
            const r = await Route.first([['code', '=', t.route_code]]);
            if (r) {
                await Line.remove([['route', '=', r.id]]);
                await Route.remove([['id', '=', r.id]]);
                console.log('  - xoá tuyến', t.route_code);
            }
        }
    }

    let nRoute = 0, nCust = 0, nLine = 0, skipCust = 0, skipLine = 0;
    for (const t of DATA) {
        let route = await Route.first([['code', '=', t.route_code]]);
        if (!route) {
            const w = await Route.write({ code: t.route_code, name: t.route_name, area: t.area, active: true });
            route = await Route.findById(w.id);
            nRoute++;
            console.log('+ Tuyến', t.route_code, '-', t.route_name, '(id=' + route.id + ')');
        } else {
            console.log('= Tuyến', t.route_code, 'đã có (id=' + route.id + ')');
        }

        let seq = 1;
        for (const c of t.customers) {
            let cust = await Customer.first([['code', '=', c.code]]);
            if (!cust) {
                const byPhone = await Customer.first([['contact_number', '=', c.contact_number]]);
                if (byPhone) { cust = byPhone; skipCust++; }
                else {
                    const w = await Customer.write({
                        code: c.code, name: c.name,
                        contact_number: c.contact_number, address_raw: c.address_raw,
                    });
                    cust = await Customer.findById(w.id);
                    nCust++;
                }
            } else { skipCust++; }

            const exist = await Line.first([['route', '=', route.id], ['customer', '=', cust.id]]);
            if (!exist) {
                await Line.write({ route: route.id, customer: cust.id, freq: FREQ, weekdays: WEEKDAYS, sequence: seq, active: true });
                nLine++;
            } else { skipLine++; }
            seq++;
        }
    }

    console.log('\n=== Tổng kết ===');
    console.log('Tuyến mới:', nRoute, '| KH mới:', nCust, '(đã có/khớp SĐT:', skipCust + ')', '| Điểm bán trong tuyến mới:', nLine, '(đã có:', skipLine + ')');
    for (const t of DATA) {
        const r = await Route.first([['code', '=', t.route_code]]);
        const cnt = r ? (await Line.search([['route', '=', r.id]])).length : 0;
        console.log('  ' + t.route_code + ' - ' + t.route_name + ': ' + cnt + ' điểm bán');
    }
    console.log('\nXong. Giờ vào màn "Phân công" gán CVKD vào 3 tuyến này để App thấy.');
    process.exit(0);
}

main().catch((e) => { console.error('Fatal:', e.message, e.stack); process.exit(1); });
