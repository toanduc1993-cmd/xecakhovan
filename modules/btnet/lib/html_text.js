/**
 * html_text — Chuyển HTML (từ trình soạn thảo rich-text trên lilog) sang TEXT THUẦN cho App Member.
 *
 * Lý do: product.description có thể được nhập bằng WYSIWYG → lưu kèm thẻ (<p>, <br/>) và HTML
 * entities (&ocirc; = ô, &agrave; = à...). App hiển thị bằng Text() thuần nên phải bóc thẻ +
 * giải mã entity, nếu không sẽ hiện nguyên mã HTML.
 *
 * Giữ ngắt dòng có nghĩa: <br>, </p>, </div>, </li> → xuống dòng; <li> → "• ".
 */

// Entity có tên (chủ yếu Latin-1 — bộ mà editor dùng để mã hoá dấu tiếng Việt) + vài ký tự hay gặp.
const NAMED = {
    amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
    hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
    bull: '•', deg: '°', copy: '©', reg: '®', trade: '™', middot: '·', laquo: '«', raquo: '»',
    agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
    ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë',
    igrave: 'ì', iacute: 'í', icirc: 'î', iuml: 'ï', ntilde: 'ñ',
    ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ', ouml: 'ö', oslash: 'ø',
    ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý', yuml: 'ÿ',
    Agrave: 'À', Aacute: 'Á', Acirc: 'Â', Atilde: 'Ã', Auml: 'Ä', Aring: 'Å', AElig: 'Æ',
    Ccedil: 'Ç', Egrave: 'È', Eacute: 'É', Ecirc: 'Ê', Euml: 'Ë',
    Igrave: 'Ì', Iacute: 'Í', Icirc: 'Î', Iuml: 'Ï', Ntilde: 'Ñ',
    Ograve: 'Ò', Oacute: 'Ó', Ocirc: 'Ô', Otilde: 'Õ', Ouml: 'Ö', Oslash: 'Ø',
    Ugrave: 'Ù', Uacute: 'Ú', Ucirc: 'Û', Uuml: 'Ü', Yacute: 'Ý',
};

/** Giải mã entity: &#123; &#x7B; và &name; */
function decodeEntities(s) {
    return String(s)
        .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => safeFromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => safeFromCodePoint(parseInt(dec, 10)))
        .replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (m, name) => (NAMED[name] !== undefined ? NAMED[name] : m));
}

function safeFromCodePoint(code) {
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
    try { return String.fromCodePoint(code); } catch (e) { return ''; }
}

/**
 * HTML → text thuần. Trả '' nếu rỗng/không phải chuỗi.
 * Chuỗi vốn đã là text thuần (không có thẻ) thì gần như giữ nguyên (chỉ decode entity + trim).
 */
function htmlToText(html) {
    if (html == null) return '';
    let s = String(html);
    if (!s.trim()) return '';
    s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');       // bỏ hẳn script/style
    s = s.replace(/<br\s*\/?>/gi, '\n');                         // xuống dòng
    s = s.replace(/<li[^>]*>/gi, '\n• ');                        // gạch đầu dòng
    // Kết thúc block → xuống dòng. Bỏ </li> vì <li> đã tự xuống dòng; nhưng PHẢI có </ul>/</ol>
    // để đoạn văn ngay sau danh sách không dính vào gạch đầu dòng cuối.
    s = s.replace(/<\/(p|div|tr|h[1-6]|ul|ol|blockquote)\s*>/gi, '\n');
    s = s.replace(/<[^>]+>/g, '');                               // bóc thẻ còn lại
    s = decodeEntities(s);
    s = s.replace(/\r\n?/g, '\n');
    s = s.replace(/[ \t ]+/g, ' ');                         // gộp khoảng trắng ngang
    s = s.replace(/ *\n */g, '\n');                              // bỏ space quanh xuống dòng
    s = s.replace(/\n{3,}/g, '\n\n');                            // tối đa 1 dòng trống
    return s.trim();
}

module.exports = { htmlToText };
