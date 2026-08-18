"""Tách địa chỉ thô (cột D) trong file tuyến giao hàng và map sang res_address.

Nguồn tham chiếu duy nhất: address-entity.csv (đơn vị hành chính 2 cấp sau sáp nhập 2025).
Output:
  - address-import.csv  : 1 dòng / khách hàng, kèm mã KH + vết map (để đối soát)
  - res-address.json    : địa chỉ duy nhất, đúng cột res_address, kèm customer_codes
  - address-review.csv  : các dòng không map được / cần người xác nhận

Chạy: python3 scripts/dia-chi-db/build_address_import.py
"""

from __future__ import annotations

import csv
import difflib
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from typing import Any

import openpyxl

BASE = Path(__file__).resolve().parent
ENTITY_CSV = BASE / "address-entity.csv"
XLSX = BASE / "DANH SÁCH TUYẾN GIAO HÀNG CÁC KÊNH (New).xlsx"
OUT_IMPORT = BASE / "address-import.csv"
OUT_JSON = BASE / "res-address.json"
OUT_REVIEW = BASE / "address-review.csv"

COUNTRY = "vnm"
NO_DISTRICT_ID = 1  # từ 1.7.2025 VN bỏ cấp huyện -> district_id trỏ về bản ghi "Không có"

# Tỉnh cũ -> tỉnh mới sau sáp nhập 2025. Địa chỉ thô còn lẫn tên cũ.
LEGACY_PROVINCE: dict[str, str] = {
    "hà giang": "Tuyên Quang",
    "yên bái": "Lào Cai",
    "bắc kạn": "Thái Nguyên",
    "bắc cạn": "Thái Nguyên",
    "vĩnh phúc": "Phú Thọ",
    "hòa bình": "Phú Thọ",
    "hoà bình": "Phú Thọ",
    "bắc giang": "Bắc Ninh",
    "hải dương": "Hải Phòng",
    "thái bình": "Hưng Yên",
    "hà nam": "Ninh Bình",
    "nam định": "Ninh Bình",
    "quảng bình": "Quảng Trị",
    "quảng nam": "Đà Nẵng",
    "kon tum": "Quảng Ngãi",
    "bình định": "Gia Lai",
    "ninh thuận": "Khánh Hòa",
    "phú yên": "Đắk Lắk",
    "đắk nông": "Lâm Đồng",
    "đăk nông": "Lâm Đồng",
    "bình thuận": "Lâm Đồng",
    "bình dương": "Hồ Chí Minh",
    "bà rịa - vũng tàu": "Hồ Chí Minh",
    "bà rịa vũng tàu": "Hồ Chí Minh",
    "vũng tàu": "Hồ Chí Minh",
    "bình phước": "Đồng Nai",
    "long an": "Tây Ninh",
    "bến tre": "Vĩnh Long",
    "trà vinh": "Vĩnh Long",
    "tiền giang": "Đồng Tháp",
    "sóc trăng": "Cần Thơ",
    "hậu giang": "Cần Thơ",
    "kiên giang": "An Giang",
    "bạc liêu": "Cà Mau",
}

# Viết tắt / biến thể tên tỉnh xuất hiện trong dữ liệu thô.
PROVINCE_ALIAS: dict[str, str] = {
    "hn": "Hà Nội",
    "tp hà nội": "Hà Nội",
    "hcm": "Hồ Chí Minh",
    "tphcm": "Hồ Chí Minh",
    "tp hcm": "Hồ Chí Minh",
    "sài gòn": "Hồ Chí Minh",
    "hp": "Hải Phòng",
    "huế": "Thừa Thiên Huế",
    "tt huế": "Thừa Thiên Huế",
    "thua thien hue": "Thừa Thiên Huế",
    "đn": "Đà Nẵng",
}

# Tiền tố cấp xã/phường trong địa chỉ thô (gồm cả viết tắt và lỗi gõ hay gặp).
# Viết tắt (tt/tx/p/x) BẮT BUỘC có dấu chấm hoặc khoảng trắng ngay sau, nếu không
# "p" sẽ ăn mất chữ đầu của mọi tên bắt đầu bằng p ("Phù Cát" -> "hù Cát").
# \b để "p" trong "Tp." không bị nhận là tiền tố phường.
WARD_PREFIX_STRONG = (
    r"(?:xã|phường|phừong|phương|pbường|thị\s*trấn|thị\s*xã|đặc\s*khu"
    r"|\b(?:tt|tx|p|x)\.?(?=\s))"
)
# Tiền tố "yếu": sau sáp nhập "TP X" thường là tên phường, nhưng cũng có thể là
# đuôi tỉnh ("thành phố Huế") nên vẫn phải kiểm tra bằng guard tên tỉnh.
WARD_PREFIX_WEAK = r"(?:thành\s*phố|\btp\.?(?=\s))"
WARD_PREFIX = rf"(?:{WARD_PREFIX_STRONG}|{WARD_PREFIX_WEAK})"
# Tiền tố cấp tỉnh trong địa chỉ thô.
PROVINCE_PREFIX = r"(?:tỉnh|thành\s*phố|tp\.?|t\.|tinh)"
# Danh từ chỉ đường/phố — tên tỉnh đứng sau các từ này là tên đường, không phải tỉnh.
# "pho" phải loại trừ "thanh pho" (thành phố Huế, thành phố Đà Nẵng...).
STREET_WORD = re.compile(
    r"(?:duong|dai lo|(?<!thanh )pho|quoc lo|ql|ngo|hem|cau|ben xe|khu do thi|dt)$"
)

NOISE_TAIL = re.compile(
    r"^(?:việt\s*nam|vn|vietnam)$", re.IGNORECASE
)


def strip_accents(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text)
    stripped = "".join(c for c in decomposed if unicodedata.category(c) != "Mn")
    return stripped.replace("đ", "d").replace("Đ", "D")


def norm(text: str) -> str:
    """Chuẩn hoá có dấu: NFC, lowercase, gộp khoảng trắng."""
    text = unicodedata.normalize("NFC", str(text)).lower()
    return re.sub(r"\s+", " ", text).strip()


def key(text: str) -> str:
    """Khoá so khớp: bỏ dấu, bỏ ký tự không phải chữ/số."""
    text = strip_accents(norm(text))
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def drop_ward_prefix(name: str) -> str:
    """'Xã Châu Thới' -> 'Châu Thới'."""
    return re.sub(rf"^{WARD_PREFIX}\s+", "", norm(name)).strip()


# ---------------------------------------------------------------- entity index


class Gazetteer:
    def __init__(self, csv_path: Path):
        rows = list(csv.DictReader(csv_path.open(encoding="utf-8")))
        self.provinces: dict[int, dict[str, Any]] = {}
        self.wards_by_province: dict[int, list[dict[str, Any]]] = defaultdict(list)

        for r in rows:
            r["id"] = int(r["id"])
            if r["name"] == "Không có":
                continue
            if not r["parent"]:
                self.provinces[r["id"]] = r

        for r in rows:
            if not r["parent"]:
                continue
            parent = int(r["parent"])
            if parent in self.provinces:
                self.wards_by_province[parent].append(r)

        # tên tỉnh -> id
        self.province_by_key: dict[str, int] = {}
        for pid, p in self.provinces.items():
            self.province_by_key[key(p["name"])] = pid
        for old, new in LEGACY_PROVINCE.items():
            pid = self.province_by_key.get(key(new))
            if pid:
                self.province_by_key.setdefault(key(old), pid)
        for alias, new in PROVINCE_ALIAS.items():
            pid = self.province_by_key.get(key(new))
            if pid:
                self.province_by_key.setdefault(key(alias), pid)

        # Hai lớp index: có dấu (ưu tiên) và bỏ dấu (dự phòng).
        # Bỏ dấu gây nhập nhằng thật sự: Ba Tơ/Ba Tô, Sơn Hà/Sơn Hạ, Mỹ Tho/Mỹ Thọ.
        self.ward_exact: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
        self.ward_loose: dict[tuple[int, str], list[dict[str, Any]]] = defaultdict(list)
        for pid, wards in self.wards_by_province.items():
            for w in wards:
                bare = drop_ward_prefix(w["name"])
                self.ward_exact[(pid, norm(bare))].append(w)
                self.ward_loose[(pid, key(bare))].append(w)

        # tên tỉnh dài trước để khớp ưu tiên chuỗi dài nhất
        self.province_keys_sorted = sorted(
            self.province_by_key, key=len, reverse=True
        )
        # tên xã/phường của từng tỉnh, dài trước, phục vụ pass quét toàn chuỗi
        self.scan_names: dict[int, list[tuple[str, dict[str, Any]]]] = {}
        for pid, wards in self.wards_by_province.items():
            names = [(norm(drop_ward_prefix(w["name"])), w) for w in wards]
            self.scan_names[pid] = sorted(names, key=lambda t: len(t[0]), reverse=True)

    def find_province(self, text: str) -> tuple[int | None, int]:
        """Trả (province_id, vị trí khớp). Bỏ qua tên tỉnh nằm trong tên đường."""
        hay = key(text)
        best: tuple[int | None, int] = (None, -1)
        for pk in self.province_keys_sorted:
            start = 0
            while True:
                pos = hay.find(pk, start)
                if pos < 0:
                    break
                start = pos + 1
                end = pos + len(pk)
                if not (pos == 0 or hay[pos - 1] == " "):
                    continue
                if not (end == len(hay) or hay[end] == " "):
                    continue
                # "Đường Hồ Chí Minh" là tên đường, không phải tỉnh
                if STREET_WORD.search(hay[:pos].rstrip()):
                    continue
                if pos > best[1]:
                    best = (self.province_by_key[pk], pos)
        return best

    def lookup_ward(self, province_id: int, name: str) -> list[dict[str, Any]]:
        """Khớp có dấu trước; chỉ rơi xuống bỏ dấu khi không có kết quả."""
        hits = self.ward_exact.get((province_id, norm(name)))
        if hits:
            return hits
        return self.ward_loose.get((province_id, key(name)), [])

    def scan_ward(self, province_id: int, text: str):
        """Quét cả chuỗi tìm tên xã/phường dài nhất (địa chỉ không có dấu phẩy)."""
        hay = norm(text)
        for name, w in self.scan_names.get(province_id, []):
            if len(name) < 4:
                continue
            pos = hay.find(name)
            while pos >= 0:
                end = pos + len(name)
                if (pos == 0 or not hay[pos - 1].isalnum()) and (
                    end == len(hay) or not hay[end].isalnum()
                ):
                    before = hay[:pos].strip(" .,-")
                    prefixed = bool(re.search(rf"{WARD_PREFIX}$", before))
                    return w, ("scan-prefix" if prefixed else "scan"), pos
                pos = hay.find(name, pos + 1)
        return None, None, None

    def fuzzy_ward(self, province_id: int, name: str, cutoff: float = 0.88):
        candidates = {
            key(drop_ward_prefix(w["name"])): w
            for w in self.wards_by_province.get(province_id, [])
        }
        hit = difflib.get_close_matches(key(name), list(candidates), n=1, cutoff=cutoff)
        return candidates[hit[0]] if hit else None


# ------------------------------------------------------------------- splitting


def split_segments(raw: str) -> list[str]:
    """Chỉ tách theo dấu phẩy. Gạch ngang để sub_parts xử lý sau, vì có tên đơn vị
    chứa gạch ('Bà Rịa - Vũng Tàu', 'Phường Xuân Hương - Đà Lạt')."""
    parts = re.split(r"[,\n;]", raw)
    return [p.strip(" .\t") for p in parts if p.strip(" .\t")]


def strip_province_tail(segments: list[str], gaz: Gazetteer, province_id: int) -> list[str]:
    """Bỏ các segment đuôi chỉ chứa tên tỉnh / 'Việt Nam'."""
    pname_keys = {
        k for k, v in gaz.province_by_key.items() if v == province_id
    }
    out = list(segments)
    while out:
        tail = out[-1]
        bare = re.sub(rf"^{PROVINCE_PREFIX}\s+", "", norm(tail)).strip()
        if NOISE_TAIL.match(norm(tail)) or key(bare) in pname_keys:
            out.pop()
            continue
        break
    return out


PREFIXED = re.compile(rf"({WARD_PREFIX})\s*(.+)$")
# Không tái dùng WARD_PREFIX_STRONG được: lookahead (?=\s) không bao giờ khớp khi
# soi riêng chuỗi tiền tố đã bắt được.
STRONG_ONLY = re.compile(
    r"^(?:xã|phường|phừong|phương|pbường|thị\s*trấn|thị\s*xã|đặc\s*khu"
    r"|(?:tt|tx|p|x)\.?)$"
)


def sub_parts(seg: str) -> list[tuple[int, str]]:
    """(offset trong segment, đoạn). Nguyên segment trước, rồi các mảnh tách bởi '-'.

    Giữ nguyên bản trước vì có tên đơn vị chứa gạch: 'Phường Xuân Hương - Đà Lạt'.
    """
    out = [(0, seg)]
    if "-" in seg:
        pos = 0
        for piece in seg.split("-"):
            lead = len(piece) - len(piece.lstrip())
            if piece.strip():
                out.append((pos + lead, piece.strip()))
            pos += len(piece) + 1
    return out


def clean_candidate(text: str, gaz: Gazetteer, province_id: int) -> str:
    """Bỏ tiền tố xã/phường lặp ('xã xã Giồng Riềng') và đuôi tỉnh dính liền."""
    cand = norm(text).strip(" ,.-")
    for _ in range(2):
        stripped = re.sub(rf"^{WARD_PREFIX}\s+", "", cand).strip(" ,.-")
        if stripped == cand:
            break
        cand = stripped
    return strip_trailing_province(cand, gaz, province_id)


def ward_candidates(segments: list[str]):
    """Sinh (seg_idx, head_len, tên_ứng_viên[, strong]) — quét từ cuối lên.

    head_len = số ký tự đầu segment cần giữ lại cho line1 (phần trước tên xã/phường).
    """
    prefixed, bare = [], []
    for idx in range(len(segments) - 1, -1, -1):
        seg = segments[idx]
        low = seg.lower()
        for off, part in sub_parts(seg):
            m = PREFIXED.search(low[off : off + len(part)])
            if m:
                strong = bool(STRONG_ONLY.match(m.group(1)))
                prefixed.append((idx, off + m.start(), m.group(2).strip(" ."), strong))
            # luôn thêm vào cả nhánh không tiền tố: tránh mất ứng viên khi
            # regex tiền tố cắt nhầm (vd tên bắt đầu bằng "Phương ...")
            bare.append((idx, off, part))
    return prefixed, bare


def extract_ward(segments: list[str], gaz: Gazetteer, province_id: int):
    """Trả (ward_entity, seg_idx, head_len, method) hoặc (None, None, None, reason)."""
    prefixed, bare = ward_candidates(segments)

    def resolve(cand: str, has_prefix: bool):
        cleaned = clean_candidate(cand, gaz, province_id)
        # Đoạn KHÔNG tiền tố mà trùng tên tỉnh (kể cả tên cũ) thì là đuôi tỉnh,
        # không phải xã/phường. Có tiền tố thì vẫn nhận, vì nhiều đơn vị mới đặt
        # theo tên tỉnh cũ: 'Phường Bắc Giang', 'Phường Kon Tum', 'Phường Sài Gòn'.
        if not has_prefix and key(cleaned) in gaz.province_by_key:
            return []
        return gaz.lookup_ward(province_id, cleaned)

    # 1) đoạn có tiền tố xã/phường/đặc khu
    for idx, head, cand, strong in prefixed:
        hits = resolve(cand, strong)
        if hits:
            return hits[0], idx, head, ("prefix" if len(hits) == 1 else "prefix-ambiguous")

    # 2) đoạn không tiền tố nhưng trùng đúng tên xã/phường
    for idx, head, cand in bare:
        hits = resolve(cand, False)
        if hits:
            return hits[0], idx, head, ("bare" if len(hits) == 1 else "bare-ambiguous")

    # 3) fuzzy trên đoạn có tiền tố (lỗi gõ, thiếu/sai dấu)
    for idx, head, cand, strong in prefixed:
        if not strong:
            continue
        w = gaz.fuzzy_ward(province_id, clean_candidate(cand, gaz, province_id))
        if w:
            return w, idx, head, "fuzzy"

    # 4) quét cả chuỗi (đã cắt đuôi tỉnh) — địa chỉ viết liền không dấu phẩy
    w, method, _ = gaz.scan_ward(province_id, ", ".join(segments))
    if w:
        return w, None, None, method

    return None, None, None, "no-ward-match"


def strip_trailing_province(text: str, gaz: Gazetteer, province_id: int) -> str:
    """'Thanh sơn Phú Thọ' -> 'Thanh sơn' (tên tỉnh dính vào cuối, không có dấu phẩy).

    Giữ nguyên chữ hoa/thường của phần còn lại.
    """
    words = text.split()
    for take in range(1, min(5, len(words))):
        tail = re.sub(rf"^{PROVINCE_PREFIX}\s+", "", norm(" ".join(words[-take:])))
        if gaz.province_by_key.get(key(tail)) == province_id:
            head = " ".join(words[:-take]).strip(" ,.-")
            head = re.sub(
                rf"\s+{PROVINCE_PREFIX}$", "", head, flags=re.IGNORECASE
            ).strip(" ,.-")
            if head:
                return head
    return text.strip(" ,.-")


DROP_TAIL = re.compile(rf"(?:{PROVINCE_PREFIX}|huyện|quận)$", re.IGNORECASE)


def build_line1(
    segments: list[str],
    ward_idx: int | None,
    head_len: int | None,
    ward_name: str | None = None,
) -> str:
    if ward_idx is not None:
        kept = list(segments[:ward_idx])
        head = segments[ward_idx][: head_len or 0]
        if head.strip(" ,.-"):
            kept.append(head)
    else:
        kept = list(segments)
        if ward_name:
            # pass quét toàn chuỗi: gỡ tên xã/phường (và tiền tố đứng trước) khỏi line1
            bare = re.escape(drop_ward_prefix(ward_name))
            kept = [
                re.sub(rf"(?:{WARD_PREFIX}\s*)?{bare}", " ", s, flags=re.IGNORECASE)
                for s in kept
            ]
    out = []
    for s in kept:
        s = re.sub(rf"{WARD_PREFIX}\s*/\s*", " ", s)  # rác kiểu "xã/phường"
        s = re.sub(r"\s+", " ", s).strip(" ,.-/")
        s = DROP_TAIL.sub("", s).strip(" ,.-/")
        if s and not NOISE_TAIL.match(norm(s)):
            out.append(s)
    return ", ".join(out).strip(" ,")


# ------------------------------------------------------------------ excel read

HEADER_ROW = 2
DATA_START = 4
COL_CODE, COL_NAME, COL_ADDR, COL_HINT, COL_PHONE, COL_ROUTE = 1, 2, 3, 4, 6, 7


def read_rows() -> list[dict[str, Any]]:
    wb = openpyxl.load_workbook(XLSX, data_only=True)
    out: list[dict[str, Any]] = []
    # Chỉ lấy sheet đầu (kho Bưu Điện). Bỏ 2 sheet Phú Thọ và Đà Nẵng.
    for ws in wb.worksheets[:1]:
        for excel_row, r in enumerate(
            ws.iter_rows(min_row=DATA_START, values_only=True), start=DATA_START
        ):
            addr = r[COL_ADDR]
            if not addr or not str(addr).strip():
                continue
            clean = unicodedata.normalize("NFC", " ".join(str(addr).split()))
            # "P.Ninh Hoà T.Khánh Hoà" -> "P. Ninh Hoà T. Khánh Hoà" (không đụng "5.7")
            clean = re.sub(r"(?<=[^\W\d_])\.(?=[^\W\d_])", ". ", clean)
            out.append(
                {
                    "sheet": ws.title,
                    "excel_row": excel_row,
                    "customer_code": str(r[COL_CODE]).strip() if r[COL_CODE] else "",
                    "customer_name": str(r[COL_NAME]).strip() if r[COL_NAME] else "",
                    "raw_address": clean,
                    "province_hint": str(r[COL_HINT]).strip() if r[COL_HINT] else "",
                    "contact_number": str(r[COL_PHONE]).strip() if r[COL_PHONE] else "",
                    "route": str(r[COL_ROUTE]).strip() if r[COL_ROUTE] else "",
                }
            )
    return out


def province_from_hint(hint: str, gaz: Gazetteer) -> int | None:
    """'BĐT Lào Cai' / 'BĐTP Hải Phòng' -> province_id."""
    if not hint:
        return None
    cleaned = re.sub(
        r"^(?:bđ|bd)\s*(?:tt|tp|t|p)?\s*", "", norm(hint), flags=re.IGNORECASE
    )
    cleaned = re.sub(r"^(?:bưu\s*điện|trung\s*tâm)\s*", "", cleaned)
    pid, _ = gaz.find_province(cleaned)
    return pid


# ----------------------------------------------------------------------- main


def main() -> None:
    gaz = Gazetteer(ENTITY_CSV)
    rows = read_rows()

    results: list[dict[str, Any]] = []
    for row in rows:
        raw = row["raw_address"]
        province_id, _ = gaz.find_province(raw)
        province_source = "address"
        if province_id is None:
            province_id = province_from_hint(row["province_hint"], gaz)
            province_source = "hint" if province_id else "none"

        rec = dict(row)
        rec.update(
            {
                "country": COUNTRY,
                "province": "",
                "province_id": "",
                "district": "",
                "district_id": NO_DISTRICT_ID,
                "ward": "",
                "ward_id": "",
                "line1": raw,
                "province_source": province_source,
                "ward_match": "",
                "status": "",
                "note": "",
            }
        )

        if province_id is None:
            rec["status"] = "review"
            rec["note"] = "không xác định được tỉnh/thành"
            results.append(rec)
            continue

        province = gaz.provinces[province_id]
        rec["province"] = province["name"]
        rec["province_id"] = province_id

        segments = strip_province_tail(split_segments(raw), gaz, province_id)
        ward, ward_idx, head_len, method = extract_ward(segments, gaz, province_id)
        rec["ward_match"] = method

        if ward is None:
            rec["status"] = "review"
            rec["note"] = f"không khớp xã/phường trong {province['name']}"
            rec["line1"] = build_line1(segments, None, None)
            results.append(rec)
            continue

        rec["ward"] = ward["name"]
        rec["ward_id"] = int(ward["id"])
        line1 = build_line1(segments, ward_idx, head_len, ward["name"])
        # địa chỉ viết liền không dấu phẩy còn sót tên tỉnh ở cuối line1
        line1 = strip_trailing_province(line1, gaz, province_id).strip(" ,.-")
        rec["line1"] = line1

        if not rec["line1"]:
            rec["line1"] = ward["name"]
            rec["note"] = "địa chỉ thô chỉ có cấp xã, line1 lấy theo tên xã"

        if method.endswith("ambiguous"):
            rec["status"] = "review"
            rec["note"] = "trùng tên xã/phường trong tỉnh — cần chọn tay"
        elif method.startswith("fuzzy"):
            rec["status"] = "review"
            rec["note"] = f"khớp gần đúng ({method}) — cần xác nhận"
        elif method == "scan":
            rec["status"] = "review"
            rec["note"] = "tên xã/phường nhận ra giữa chuỗi, không có tiền tố — cần xác nhận"
        elif province_source == "hint":
            # địa chỉ thô thiếu tên tỉnh; tỉnh lấy từ cột 'Bưu điện tỉnh'.
            # Xã/phường khớp đúng trong tỉnh đó => tự kiểm chứng, coi là hợp lệ.
            rec["status"] = "ok"
            rec["note"] = "tỉnh lấy từ cột 'Bưu điện tỉnh' (xã/phường khớp trong tỉnh)"
        else:
            rec["status"] = "ok"

        results.append(rec)

    fields = [
        "sheet",
        "excel_row",
        "customer_code",
        "customer_name",
        "raw_address",
        "province_hint",
        "contact_number",
        "route",
        "country",
        "province",
        "province_id",
        "district",
        "district_id",
        "ward",
        "ward_id",
        "line1",
        "province_source",
        "ward_match",
        "status",
        "note",
    ]

    with OUT_IMPORT.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(r for r in results if r["status"] == "ok")

    with OUT_REVIEW.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(r for r in results if r["status"] != "ok")

    # Địa chỉ duy nhất theo (ward_id, line1) — trùng khoá find_or_create của res.address.
    unique: dict[tuple[int, str], dict[str, Any]] = {}
    for r in results:
        if r["status"] != "ok":
            continue
        k = (r["ward_id"], norm(r["line1"]))
        rec = unique.setdefault(
            k,
            {
                "country": COUNTRY,
                "province": r["province"],
                "province_id": r["province_id"],
                "district": "",
                "district_id": NO_DISTRICT_ID,
                "ward": r["ward"],
                "ward_id": r["ward_id"],
                "line1": r["line1"],
                "line2": "",
                "customers": [],
            },
        )
        code = r["customer_code"]
        if code and not any(c["code"] == code for c in rec["customers"]):
            rec["customers"].append(
                {
                    "code": code,
                    "name": r["customer_name"],
                    "contact_number": r["contact_number"],
                    "address_raw": r["raw_address"],
                }
            )

    OUT_JSON.write_text(
        json.dumps(list(unique.values()), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    ok = sum(1 for r in results if r["status"] == "ok")
    print(f"tổng dòng có địa chỉ : {len(results)}")
    print(f"map tự động (ok)     : {ok}  -> {OUT_IMPORT.name}")
    print(f"địa chỉ duy nhất     : {len(unique)}  -> {OUT_JSON.name}")
    print(f"cần review           : {len(results) - ok}  -> {OUT_REVIEW.name}")
    from collections import Counter

    print("phân loại review     :", dict(Counter(
        r["note"] for r in results if r["status"] != "ok"
    )))


if __name__ == "__main__":
    main()
