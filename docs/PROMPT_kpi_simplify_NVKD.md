# Prompt thực thi — Đơn giản hoá "KPI Nhân viên kinh doanh" (module kpi)

> Dán nguyên khối này vào Claude Code (VSCode) khi đang mở repo `lilog1-prod`.
> Đã có sẵn nhánh **`KPI_Update`** (tách từ `prod`, đã chứa đầy đủ module `kpi` + tính năng "Chỉ tiêu các kênh"). Hãy làm trên nhánh này.

---

## 0. Mục tiêu

Rút gọn phần **KPI Nhân viên kinh doanh** theo đúng nhu cầu thực tế của user. User chỉ cần: **gán KPI → tổng hợp KPI đã gán → theo dõi % thực đạt** (`% = thực đạt / chỉ tiêu`). Bỏ toàn bộ cơ chế "điều kiện đạt", công thức, xếp loại theo thang, điểm tổng theo trọng số.

### Quyết định đã CHỐT (không hỏi lại)
1. **Đánh giá chỉ còn % đạt mỗi KPI.** Bỏ hết: điều kiện đạt (compare/formula), logic AND/OR, `eval_method` (BINARY/PERCENT/BOTH), `grade_scale` (xếp loại), điểm tổng cá nhân, `weight` (trọng số), xếp hạng theo điểm.
2. **Nguồn thực đạt "Nhập tay / Tự động":** *cách* lấy số tự động vẫn cấu hình ở **loại KPI** (`kpi.definition` giữ `object`/`agg`/`filter_scope`/`source` làm mặc định). Nhưng **lựa chọn nhập tay hay tự động cho từng kỳ chuyển xuống lúc GÁN** (`kpi.assignment.source`). Ví dụ cùng KPI "Doanh thu": tháng 5 = nhập tay, tháng 6 = tự động.
3. **Job tự động kéo số liệu vẫn để ĐỢT SAU.** Vòng này chỉ làm schema + selector + ràng buộc nhập tay. Khi `assignment.source = 'auto'`: khoá ô nhập tay, hiển thị "chờ hệ thống tính"; cho phép "Ghi đè" (manager) để nhập tay kèm lý do.
4. **KHÔNG đụng** tính năng "Chỉ tiêu các kênh" (`kpi.channel.target*`, `views/channel-target*`) — đó là phần khác.

### Lưu ý môi trường
- Sandbox không xoá được `.git/index.lock`; nếu gặp lỗi lock khi commit, xử lý ở máy thật. Commit cuối theo style repo: `refactor(kpi): rút gọn KPI NVKD — bỏ điều kiện/xếp loại, chuyển nguồn về assignment`.
- Thứ tự `db.register` model quan trọng (relationship resolve khi model tham chiếu đã đăng ký).
- Pug compile kiểm tra bằng `basedir: 'views/metronic'`.

---

## 1. Migration mới — `migrations/<timestamp>_kpi-simplify.js`

Tạo migration mới (đừng sửa `1779000000001_kpi-core.js`). Nội dung `up`:
- `pgm.dropTable('kpi_condition')`.
- `kpi_assignment`: `addColumn source varchar(20) notNull default 'manual'`; `dropColumns(['weight','logic','eval_method','grade_scale'])`.
- `kpi_definition`: `dropColumns(['eval_method','grade_scale'])`. (GIỮ `source`, `object`, `agg`, `filter_scope`, `unit`.)
- `kpi_actual`: `dropColumn('value_detail')`.

`down`: làm ngược lại (tạo lại bảng `kpi_condition` theo schema cũ trong `kpi-core`, add lại các cột đã drop, drop cột `source` ở assignment). Tham chiếu schema cũ trong `migrations/1779000000001_kpi-core.js`.

---

## 2. Models (`modules/kpi/models/`, `modules/kpi/index.js`)

**Xoá file** `kpi.condition.js`. Gỡ `'kpi.condition'` khỏi mảng `models` trong `index.js`.

**`kpi.definition.js`:**
- Bỏ field `eval_method`, `grade_scale`. Bỏ import `validateGradeScale` và khối xử lý `grade_scale`/`eval_method` trong `write()`. Giữ `source` (validate auto|manual như cũ). Giữ guard `remove()` (không xoá KPI đang gán).
- Sửa `SEED_DEFINITIONS` trong `index.js`: bỏ `eval_method: 'BOTH'` ở 3 dòng seed.

**`kpi.assignment.js`:**
- Field: bỏ `weight`, `logic`, `eval_method`, `grade_scale`. **Thêm** `source: { datatype: DATATYPES.SHORT_STRING, label: 'Nguồn thực đạt' }` (giá trị 'manual'|'auto').
- `write()`: bỏ toàn bộ validate điều kiện + đồng bộ `kpi.condition` (xoá `_validate_conditions`, khối `args.conditions`, các hằng `LOGICS/EVAL_METHODS/COND_TYPES/OPERATORS`, import `kpi_formula`, `validateGradeScale`). Thêm: nếu `args.source` rỗng, mặc định lấy từ `definition.source` của `args.kpi` (đọc 1 phát) hoặc 'manual'; validate `source` ∈ {manual, auto}.
- `read()`: bỏ load `conditions`. Vẫn trả `actual` + tên hiển thị (`saleman_name`, `kpi_name`, `kpi_unit`). Thêm `source` vào fields nếu cần.

**`kpi.actual.js`:**
- Bỏ field `value_detail`.
- `write()`: đổi nguồn quyết định ghi đè từ `definition.source` → **`assignment.source`** (đọc `kpi.assignment` theo `assignmentId`, lấy `source`). Logic giữ nguyên: khi `source==='auto'` và ghi tay (có `value`) và không phải `system_compute` → ép `source_type='override'`, bắt buộc `note`, snapshot số cũ vào `meta`. Giữ guard khoá kỳ.

---

## 3. Libs (`modules/kpi/lib/`)

**Xoá** `kpi_formula.js`.

**`kpi_eval.js` — viết lại gọn:**
- `evaluate(assignment, actual)` → `{ missing, pct }`. `missing` khi không có `actual.value`. `pct = target>0 ? round1(value/target*100) : 0`.
- Bỏ hết: `evalCondition`, `describe`, `gradeFor`, `parseScale`, `compare`, `validateGradeScale`, `summarize`, `DEFAULT_GRADE_SCALE`, `DEFAULT_SCORE_CAP`, `OP_SYMBOL`. Giữ `fmt` (excel dùng) + `round1`.
- Cập nhật `module.exports` chỉ còn `{ evaluate, fmt }`.

**`results.js`:**
- `collect()`: bỏ fallback eval_method/grade; vẫn gắn `a.definition` (cho `unit`/`source`) + `a.result = kpi_eval.evaluate(a, a.actual)`.
- Bỏ `load_settings` (không còn score_cap/overall_grade_scale).
- `by_saleman()` → đổi thành danh sách theo dõi: mỗi NVKD × KPI một dòng (hoặc gom theo NVKD) gồm `kpi_name, unit, target, actual_value, pct, missing, source`. Bỏ `summarize`/điểm tổng/xếp hạng. Sắp theo tên NVKD rồi KPI.
- `scorecard()` → giữ dạng "1 NVKD xem các KPI + % đạt" nhưng bỏ `summary` điểm tổng, bỏ `conditions`. Mỗi item: `kpi_name, unit, target, actual, pct, missing, source`.
- `grid()` (màn nhập): bỏ `metrics`. Mỗi dòng: `assignment, saleman, saleman_name, kpi_name, unit, target, source, actual, locked, result(pct)`.
- `preview()`: trả `kpi_eval.evaluate` (chỉ `{missing, pct}`).
- `lock()`: giữ nguyên.

**`settings.js`:** bỏ `kpi.score_cap` và `kpi.overall_grade_scale` (không còn dùng). Nếu thành rỗng thì để `DEFAULT_SETTINGS = []` và `install()` vẫn chạy không lỗi.

**`excel_export.js`:** rút gọn "mẫu chỉ tiêu" — bỏ cột metric/điều kiện/trọng số. Mỗi loại KPI chỉ còn cột "Chỉ tiêu"; cột "Ghi chú" giữ. Bỏ phụ thuộc `conditions`, `weight`, `kpi_eval.describe`. Nếu muốn giảm rủi ro, đơn giản hoá `collect_groups`/`person_cells`/`build_layout` cho khớp (chỉ target theo từng KPI + note).

---

## 4. Controller + routes (`controller.js`, `index.js`)

- Bỏ `ctrl.formula_test` và route `kpi-formula-test`.
- `actual_preview`: bỏ `value_detail` trong body (chỉ `assignment` + `value`).
- `results_data`, `results_scorecard`, `results_export`, `overview_export`: cập nhật theo cấu trúc mới của `results.js`/`excel_export.js` (bỏ cột điểm tổng/xếp loại/đạt; export chỉ % đạt).

---

## 5. Views (`modules/kpi/views/`)

**`assign.pug`:** bỏ toàn bộ khối "Điều kiện đạt" (cond editor, nút Chạy thử công thức), bỏ ô `eval_method`, `logic`, `weight`, `grade-scale-editor`. Giữ: chọn `kpi.definition`, `target`. **Thêm** select **Nguồn thực đạt**: `Nhập tay` (manual) / `Tự động` (auto) — lưu vào `b.form.source`. Bỏ các hàm JS liên quan formula/cond (`newCond`, `addCond`, `testFormula`, `runFormula`, `desc`, `normalizeGradeScale`...). `save()` chỉ gửi `{saleman, period, kpi, target, source, note}`.

**`actual.pug`:** bỏ các ô nhập theo `metrics` (chỉ còn 1 ô "Thực đạt" = `value`). Bỏ cột/preview `grade` và `passed` — preview chỉ hiển thị `pct%`. Giữ logic `source==='auto'` → khoá ô + nút "Ghi đè" + bắt buộc ghi chú. Bỏ `value_detail` trong payload.

**`overview.pug`:** bỏ cột `Logic`, `Số điều kiện`, `Cách đánh giá`, `Trọng số`. Cột còn lại: NVKD, Kỳ, KPI, Chỉ tiêu, **Nguồn** (nhập tay/tự động). Bỏ `evalLabel`/`evals`.

**`results.pug`:** đổi tiêu đề thành "Theo dõi % thực đạt". Bảng bỏ cột `Hạng`, `Đạt`, `Điểm tổng`, `Xếp loại tổng`. Hiển thị mỗi NVKD × KPI: KPI, Chỉ tiêu, Thực đạt, **% đạt** (thanh progress giữ được, màu theo mốc 100/80 nếu muốn nhưng KHÔNG gọi nó là "xếp loại"). Bỏ scorecard điều kiện ✓/✗ (hoặc rút gọn modal chỉ liệt kê % mỗi KPI). Bỏ `gradeBadge`/`barClass theo grade`.

**`catalog.pug`:** bỏ cột & field `Cách đánh giá` (`eval_method`) và `Thang xếp loại` (`grade_scale` + `grade-scale-editor`). Giữ `Nguồn thực đạt` (mặc định của loại KPI). Sửa `templateModel` bỏ `eval_method`/`grade_scale`. Bỏ `normalizeGradeScale` trong `save()`.

**`_components.pug`:** bỏ `Vue.component('grade-scale-editor')`, `gradeRowText`, `normalizeGradeScale`, `descCondVN`. Giữ `fmtVN`.

---

## 6. Tests (`modules/kpi/test/`)

- **Xoá** `test_kpi_formula.js`.
- `test_kpi_eval.js`: bỏ các case về điều kiện/grade/summarize/weight; giữ + sửa case `evaluate` chỉ kiểm `{missing, pct}` (target 0 → pct 0; thiếu actual → missing).
- `test_kpi_excel_export.js`: cập nhật theo layout mới (bỏ cột metric/điều kiện/trọng số). Giữ case 501/skip aspose.

---

## 7. Kiểm tra trước khi báo xong (chạy hết, phải sạch)
1. `node -c` mọi file JS sửa/mới.
2. `npx eslint modules/kpi/` → exit 0.
3. Pug: `node -e "require('pug').compileFile('modules/kpi/views/<file>.pug',{basedir:'views/metronic'})"` cho cả 5 view.
4. `node --test modules/kpi/test/test_*.js` → pass (trừ skip aspose).
5. Mock-run migration mới (pgm giả) xác nhận drop/alter đúng; hoặc `npm run migrate` nếu có DB.
6. Grep đảm bảo KHÔNG còn tham chiếu mồ côi: `grep -rn "condition\|grade_scale\|eval_method\|kpi_formula\|value_detail\|weight\|summarize" modules/kpi` — chỉ còn ở chỗ hợp lệ (vd comment, hoặc đã xoá hết).

## 8. Sau khi xong
- Restart app để nạp lại model/route/menu.
- Commit trên nhánh `KPI_Update`. KHÔNG merge vào prod/dev — để user review.
- Ghi chú lại: job auto kéo số liệu thực đạt vẫn là việc đợt sau (assignment.source='auto' hiện chỉ khoá nhập tay + cho ghi đè).
