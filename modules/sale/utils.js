const { crc16ccitt } = require('crc');
const numeral = require('numeral');

const BANKS = [
    {
      "name": "Ngân hàng TMCP An Bình",
      "code": "ABB",
      "bin": 970425
    },
    {
      "name": "Ngân hàng TMCP Á Châu",
      "code": "ACB",
      "bin": 970416
    },
    {
      "name": "Ngân hàng TMCP Bắc Á",
      "code": "BAB",
      "bin": 970409
    },
    {
      "name": "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam",
      "code": "BIDV",
      "bin": 970418
    },
    {
      "name": "Ngân hàng TMCP Bảo Việt",
      "code": "BVB",
      "bin": 970438
    },
    {
      "name": "TMCP Việt Nam Thịnh Vượng - Ngân hàng số CAKE by VPBank",
      "code": "CAKE",
      "bin": 546034
    },
    {
      "name": "Ngân hàng Thương mại TNHH MTV Xây dựng Việt Nam",
      "code": "CBB",
      "bin": 970444
    },
    {
      "name": "Ngân hàng TNHH MTV CIMB Việt Nam",
      "code": "CIMB",
      "bin": 422589
    },
    {
      "name": "Ngân hàng Citibank, N.A. - Chi nhánh Hà Nội",
      "code": "CITIBANK",
      "bin": 533948
    },
    {
      "name": "Ngân hàng Hợp tác xã Việt Nam",
      "code": "COOPBANK",
      "bin": 970446
    },
    {
      "name": "DBS Bank Ltd - Chi nhánh Thành phố Hồ Chí Minh",
      "code": "DBS",
      "bin": 796500
    },
    {
      "name": "Ngân hàng TMCP Đông Á",
      "code": "DOB",
      "bin": 970406
    },
    {
      "name": "Ngân hàng TMCP Xuất Nhập khẩu Việt Nam",
      "code": "EIB",
      "bin": 970431
    },
    {
      "name": "Ngân hàng Thương mại TNHH MTV Dầu Khí Toàn Cầu",
      "code": "GPB",
      "bin": 970408
    },
    {
      "name": "Ngân hàng TMCP Phát triển Thành phố Hồ Chí Minh",
      "code": "HDB",
      "bin": 970437
    },
    {
      "name": "Ngân hàng TNHH MTV Hong Leong Việt Nam",
      "code": "HLBVN",
      "bin": 970442
    },
    {
      "name": "Ngân hàng TNHH MTV HSBC (Việt Nam)",
      "code": "HSBC",
      "bin": 458761
    },
    {
      "name": "Ngân hàng Công nghiệp Hàn Quốc - Chi nhánh TP. Hồ Chí Minh",
      "code": "IBK - HCM",
      "bin": 970456
    },
    {
      "name": "Ngân hàng Công nghiệp Hàn Quốc - Chi nhánh Hà Nội",
      "code": "IBK - HN",
      "bin": 970455
    },
    {
      "name": "Ngân hàng TMCP Công thương Việt Nam",
      "code": "ICB",
      "bin": 970415
    },
    {
      "name": "Ngân hàng TNHH Indovina",
      "code": "IVB",
      "bin": 970434
    },
    {
      "name": "Ngân hàng Kookmin - Chi nhánh Thành phố Hồ Chí Minh",
      "code": "KBHCM",
      "bin": 970463
    },
    {
      "name": "Ngân hàng Kookmin - Chi nhánh Hà Nội",
      "code": "KBHN",
      "bin": 970462
    },
    {
      "name": "Ngân hàng Đại chúng TNHH Kasikornbank",
      "code": "KBank",
      "bin": 668888
    },
    {
      "name": "Ngân hàng KEB Hana – Chi nhánh Thành phố Hồ Chí Minh",
      "code": "KEBHANAHCM",
      "bin": 970466
    },
    {
      "name": "Ngân hàng KEB Hana – Chi nhánh Hà Nội",
      "code": "KEBHANAHN",
      "bin": 970467
    },
    {
      "name": "Ngân hàng TMCP Kiên Long",
      "code": "KLB",
      "bin": 970452
    },
    {
      "name": "Ngân hàng TMCP Bưu điện Liên Việt",
      "code": "LPBANK",
      "bin": 970449
    },
    {
      "name": "Công ty Tài chính TNHH MTV Mirae Asset (Việt Nam)",
      "code": "MAFC",
      "bin": 977777
    },
    {
      "name": "Ngân hàng TMCP Quân đội",
      "code": "MB",
      "bin": 970422
    },
    {
      "name": "Ngân hàng TMCP Hàng Hải",
      "code": "MSB",
      "bin": 970426
    },
    {
      "name": "Ngân hàng TMCP Nam Á",
      "code": "NAB",
      "bin": 970428
    },
    {
      "name": "Ngân hàng TMCP Quốc Dân",
      "code": "NCB",
      "bin": 970419
    },
    {
      "name": "Ngân hàng Nonghyup - Chi nhánh Hà Nội",
      "code": "NHB HN",
      "bin": 801011
    },
    {
      "name": "Ngân hàng TMCP Phương Đông",
      "code": "OCB",
      "bin": 970448
    },
    {
      "name": "Ngân hàng Thương mại TNHH MTV Đại Dương",
      "code": "Oceanbank",
      "bin": 970414
    },
    {
      "name": "Ngân hàng TNHH MTV Public Việt Nam",
      "code": "PBVN",
      "bin": 970439
    },
    {
      "name": "Ngân hàng TMCP Xăng dầu Petrolimex",
      "code": "PGB",
      "bin": 970430
    },
    {
      "name": "Ngân hàng TMCP Đại Chúng Việt Nam",
      "code": "PVCB",
      "bin": 970412
    },
    {
      "name": "Ngân hàng TMCP Sài Gòn",
      "code": "SCB",
      "bin": 970429
    },
    {
      "name": "Ngân hàng TNHH MTV Standard Chartered Bank Việt Nam",
      "code": "SCVN",
      "bin": 970410
    },
    {
      "name": "Ngân hàng TMCP Đông Nam Á",
      "code": "SEAB",
      "bin": 970440
    },
    {
      "name": "Ngân hàng TMCP Sài Gòn Công Thương",
      "code": "SGICB",
      "bin": 970400
    },
    {
      "name": "Ngân hàng TMCP Sài Gòn - Hà Nội",
      "code": "SHB",
      "bin": 970443
    },
    {
      "name": "Ngân hàng TNHH MTV Shinhan Việt Nam",
      "code": "SHBVN",
      "bin": 970424
    },
    {
      "name": "Ngân hàng TMCP Sài Gòn Thương Tín",
      "code": "STB",
      "bin": 970403
    },
    {
      "name": "Ngân hàng TMCP Kỹ thương Việt Nam",
      "code": "TCB",
      "bin": 970407
    },
    {
      "name": "Ngân hàng số Timo by Ban Viet Bank (Timo by Ban Viet Bank)",
      "code": "TIMO",
      "bin": 963388
    },
    {
      "name": "Ngân hàng TMCP Tiên Phong",
      "code": "TPB",
      "bin": 970423
    },
    {
      "name": "Ngân hàng United Overseas - Chi nhánh TP. Hồ Chí Minh",
      "code": "UOB",
      "bin": 970458
    },
    {
      "name": "TMCP Việt Nam Thịnh Vượng - Ngân hàng số Ubank by VPBank",
      "code": "Ubank",
      "bin": 546035
    },
    {
      "name": "Ngân hàng TMCP Việt Á",
      "code": "VAB",
      "bin": 970427
    },
    {
      "name": "Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam",
      "code": "VBA",
      "bin": 970405
    },
    {
      "name": "Ngân hàng Chính sách Xã hội",
      "code": "VBSP",
      "bin": 999888
    },
    {
      "name": "Ngân hàng TMCP Ngoại Thương Việt Nam",
      "code": "VCB",
      "bin": 970436
    },
    {
      "name": "Ngân hàng TMCP Bản Việt",
      "code": "VCCB",
      "bin": 970454
    },
    {
      "name": "Ngân hàng TMCP Quốc tế Việt Nam",
      "code": "VIB",
      "bin": 970441
    },
    {
      "name": "Ngân hàng TMCP Việt Nam Thương Tín",
      "code": "VIETBANK",
      "bin": 970433
    },
    {
      "name": "Trung tâm dịch vụ tài chính số VNPT- Chi nhánh Tổng công ty truyền thông (VNPT Fintech)",
      "code": "VNPTMONEY",
      "bin": 971011
    },
    {
      "name": "Ngân hàng TMCP Việt Nam Thịnh Vượng",
      "code": "VPB",
      "bin": 970432
    },
    {
      "name": "Ngân hàng Liên doanh Việt - Nga",
      "code": "VRB",
      "bin": 970421
    },
    {
      "name": "Tổng Công ty Dịch vụ số Viettel - Chi nhánh tập đoàn công nghiệp viễn thông Quân Đội",
      "code": "VTLMONEY",
      "bin": 971005
    },
    {
      "name": "Ngân hàng TNHH MTV Woori Việt Nam",
      "code": "WVN",
      "bin": 970457
    },
    {
      "name": "Ví điện tử MoMo",
      "code": "MOMO",
      "bin": "momo"
    },
    {
      "name": "Viettel Money - Tài khoản tiền di động",
      "code": "VIETTELMONEY",
      "bin": "viettelmoney"
    }
]
class QR {
    constructor(){
        this._value = '';
    }

    add(id, value){
        let val = '' + value;
        this._value += `${id}${numeral(val.length).format('00')}${val}`;
    }
    value(){
        return this._value;
    }
    image(){
        //return qr image.
    }
    add_crc(){
        this._value += '6304';
        let crc = crc16ccitt(this._value).toString(16);
        this._value += crc.toUpperCase();
    }
}

function gen_string(rep, amount, description){
    let qr = new QR();
    qr.add('00', '01');
    qr.add('01', '12');
    qr.add('38', rep); //thong tin nguoi thu huong
    qr.add('53', '704');
    qr.add('54', ''+amount);
    qr.add('58', 'VN');
    qr.add('62', description); //noi dung
    qr.add_crc();
    return qr.value();
}

function gen_vietqr(bank_id, account_number, amount, description){
    let bank = new QR();
    bank.add('00', bank_id);
    bank.add('01', account_number);
    let beneficiary = new QR();
    beneficiary.add('00', 'A000000727');//ma dinh danh cua NAPAS
    beneficiary.add('01', bank.value());
    beneficiary.add('02', 'QRIBFTTA'); //ck vao so tk
    let dmark = new QR();
    dmark.add('08', description);
    return gen_string(beneficiary.value(), amount, dmark.value());
}

module.exports = {
    gen_vietqr,
    BANKS,
}