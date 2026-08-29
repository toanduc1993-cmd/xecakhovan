const {Model, DATATYPES} = require('./base');
const required = true;
const AddressEntity = require('./res.address.entity');
const Party = require('./res.party');

class Address extends Model {
    constructor(db){
        let entity = new AddressEntity(db);
        let party = new Party(db);
        super("res_address", {
            id: {pk: true, datatype: "serial"},
            country: {datatype: "VARCHAR(3)", required: true},
            province: {datatype: DATATYPES.SHORT_STRING},
            province_id: {datatype: DATATYPES.INTEGER, relationship: {model: entity, ondelete: "CASCADE"}, required},
            district: {datatype: DATATYPES.SHORT_STRING},
            district_id: {datatype: DATATYPES.INTEGER, relationship: {model: entity, ondelete: "CASCADE"}, required},
            ward: {datatype: DATATYPES.SHORT_STRING},
            ward_id: {datatype: DATATYPES.INTEGER, relationship: {model: entity, ondelete: "CASCADE"}, required},
            line1: {datatype: DATATYPES.STRING},
            line2: {datatype: DATATYPES.SHORT_STRING},
            lat: {datatype: DATATYPES.FLOAT, label: 'Latitude'},
            lng: {datatype: DATATYPES.FLOAT, label: 'Longitude'},
            party: {datatype: DATATYPES.INTEGER, relationship: {model: party, ondelete: "CASCADE"}}
        }, db)
        this.entities = entity;
        this.countries = {
            VNM: {code: "vnm", name: "Việt Nam"}
        }
        this.app = db.app;
        this.NO_ADDRESS = 1;
        this.PROTECT_ID_BELOW = 1;
    }
    
    permissions(){
        return {
            write: "res_address",
            read: "res_address",
            add_mine: true,
            my_address: true
        }
    }

    /**
     * Tìm địa chỉ khớp CHÍNH XÁC (cùng phường/xã + cùng line1), chưa có thì tạo mới.
     * Tỉnh/huyện suy ra từ cây res.address.entity nên caller chỉ cần ward_id + line1.
     *
     * addr.lat/addr.lng (tuỳ chọn): ghi luôn toạ độ vào bản ghi — tạo mới thì ghi 1 lần cùng
     * lúc, bản ghi có sẵn thì cập nhật nếu khác. Caller không truyền → KHÔNG đụng toạ độ cũ.
     *
     * LƯU Ý cho caller: bản ghi địa chỉ DÙNG CHUNG cho mọi đối tượng cùng (phường/xã + số
     * nhà), nên truyền lat/lng vào đây là đổi toạ độ của cả nhóm đó. Toạ độ riêng của từng
     * điểm (vd GPS cửa hàng) phải lưu ở bảng của platform, đừng nhét vào đây.
     */
    async find_or_create(addr){
        let ad = await this.first([['ward_id', '=', addr.ward_id], ['line1', 'IEQ', addr.line1]]);
        const coords = this.parse_coords(addr);
        if (ad){
            const same = coords && ad.lat != null && ad.lng != null
                && Number(ad.lat) === coords.lat && Number(ad.lng) === coords.lng;
            if (coords && !same){
                // Truyền kèm district_id: write() tự đặt district_id = 1 khi thiếu (mô hình
                // 2 cấp từ 1.7.2025), update từng phần mà bỏ trống sẽ xoá quận/huyện của
                // địa chỉ cũ 3 cấp.
                await this.write({id: ad.id, district_id: ad.district_id, lat: coords.lat, lng: coords.lng});
                ad.lat = coords.lat;
                ad.lng = coords.lng;
            }
            return ad;
        }
        //create new address
        const Entity = this.db.getModel('res.address.entity');
        const ward = await Entity.findById(addr.ward_id);
        const ward_parent = ward.parent ? await Entity.findById(ward.parent) : 1;
        let address = {};
        if (ward_parent.parent){
            //đây là huyện cũ.
            const province = await Entity.findById(ward_parent.parent);
            address = {
                country: 'vnm',
                province: province.name,
                province_id: province.id,
                district: ward_parent.name,
                district_id: ward_parent.id,
                ward: ward.name,
                ward_id: ward.id,
                line1: addr.line1
            }
        }else{
            //ward_parent là tỉnh.
            address = {
                country: 'vnm',
                province: ward_parent.name,
                province_id: ward_parent.id,
                district: '',
                district_id: 1,
                ward: ward.name,
                ward_id: ward.id,
                line1: addr.line1
            }
        }
        // Sau khi dựng payload để dùng chung cho cả 2 nhánh (2 cấp / 3 cấp), và là giá trị
        // ĐÃ parse — gán thẳng addr.lat sẽ đẩy nguyên chuỗi "21,028511" xuống DB.
        if (coords){
            address.lat = coords.lat;
            address.lng = coords.lng;
        }
        let a = await this.write(address);
        address.id = a.id;
        return address;
    }

    /**
     * Cặp toạ độ hợp lệ từ addr, hoặc null nếu caller không khai. Khai thiếu một vế hoặc sai
     * kiểu/khoảng thì NÉM LỖI — toạ độ sai chỉ lộ ra khi mở bản đồ, lúc đó không truy được nguồn.
     */
    parse_coords(addr){
        addr = addr || {};
        const num = (raw, label) => {
            // Dấu phẩy thập phân: Excel locale vi-VN xuất "21,028511".
            const str = raw == null ? '' : String(raw).trim().replace(',', '.');
            if (!str) return null;
            const n = Number(str);
            if (!Number.isFinite(n)){
                throw new Error(`${label} "${raw}" không phải toạ độ hợp lệ`);
            }
            return n;
        };
        const lat = num(addr.lat, 'Vĩ độ');
        const lng = num(addr.lng, 'Kinh độ');
        if (lat === null && lng === null) return null;
        if (lat === null || lng === null){
            throw new Error('Toạ độ phải có đủ cả vĩ độ và kinh độ');
        }
        // Vĩ độ ngoài -90..90 gần như luôn là ca đảo nhầm 2 giá trị (kinh độ VN ~102..110).
        if (lat < -90 || lat > 90){
            throw new Error(`Vĩ độ ${lat} ngoài khoảng -90..90 — có nhầm với kinh độ không?`);
        }
        if (lng < -180 || lng > 180){
            throw new Error(`Kinh độ ${lng} ngoài khoảng -180..180`);
        }
        return {lat, lng};
    }

    async add_mine(args){
        args.party = this.user.party_id;
        return this.write(args, {});
    }

    async my_address(){
        return this.search([['party', '=', this.user.party_id]], {});
    }

    async search(domains, options){
        if (!options){
            options = {};
        }
        if (options.q){
            domains = domains || [];
            domains.push("|")
            domains.push(["line1", "ilike", options.q])
            domains.push(["ward", "ilike", options.q])
        }
        let results = await super.search(domains, options);
        for(let record of results){
            if (record.district_id != 1){
                record.ward = `${record.ward} (${record.district})`
            }
            record.display_text = [record.line1, record.ward, record.province].filter(i => !!i).join(", ");
        }
        return results;
    }

    format_display_text(record){
        if (record.district_id != 1){
            record.ward = `${record.ward} (${record.district})`
        }
        return [record.line1, record.ward, record.province].filter(i => !!i).join(", ");
    }

    async write(data, options={}){
        const Entity = this.db.getModel('res.address.entity');
        //từ ngày 1.7.2025, Việt Nam không còn huyện nữa.
        if (!data.district_id){
            data.district_id = 1;
        }
        if (data.ward_id){
            const ward = await Entity.findById(data.ward_id);
            data.ward = ward.name;
        }
        return this._write(data, options);
    }

    async init(){
        await super.init();
        //create default address
        await this.entities.write({
            country: "vnm", name: "Không có", prefix: "-", _insert: true
        });
        await this.write({
            country: "vnm",
            province: "",
            district: "",
            ward: "",
            line1: "Không có",
            province_id: 1,
            district_id: 1,
            ward_id: 1,
            _insert: true
        });
    }
}

module.exports = Address;