# SPEC — Tách module `integ-xeca` khỏi Lilog thành gói riêng do team XECA phát triển

- **Ngày:** 2026-11-26 · **Trạng thái:** Nháp, chờ Arch Lead duyệt
- **Căn cứ:** ADR XK-0002 (Lilog BTCOM làm chủ tồn kho), XK-0003 (tích hợp chỉ qua REST + queue), `SPEC-lilog-btcom-tich-hop.md`
- **Người nhận:** Arch Lead, đội Lilog (repo `btnet-core`), team XECA (bên phát triển module)
- **Vai trò dùng trong tài liệu:**
  - **Maintainer Lilog**: người giữ repo Lilog, duyệt và đưa phiên bản module vào Lilog;
  - **Team XECA**: bên ngoài tổ chức, tiếp quản và phát triển module.

## 1. Mục tiêu

Team XECA tiếp quản module `integ-xeca` và phát triển trên repo của họ. Họ **không cần tài khoản hay seat** trong tổ chức `liberico-ai` và **không thấy mã nguồn Lilog**.

Lilog vẫn quyết định phiên bản nào được lên LAB và prod. Mọi phiên bản đều được duyệt dưới dạng PR trên Lilog.

**Ngoài phạm vi:**
- Đổi nghiệp vụ tích hợp. Spec này chỉ đổi cách đóng gói và vận hành, không đổi hành vi.
- Đổi cách tích hợp với XECA Kho vận. Hai bên vẫn chỉ gọi nhau qua REST + queue (ADR XK-0003).

## 2. Quyết định đã chốt

| # | Quyết định | Lý do |
|---|---|---|
| D1 | Module trở thành gói `@liberico-ai/integ-xeca`. Lõi Lilog được sửa để nạp module từ gói, ngoài kiểu `modules/<tên>` hiện có. | Module tách khỏi cấu trúc thư mục của Lilog. Các module khác giữ nguyên. |
| D2 | **Không** dùng registry. Mã nguồn của mỗi phiên bản được chép vào `packages/integ-xeca/` trong Lilog rồi commit. Lilog khai dependency `file:` (giống `aspose.cells.node` và `template-core`). | Không phải đặt token ở CI, Dockerfile, server prod hay máy người phát triển. `Dockerfile` và `deploy.yml` không phải sửa. Prod vẫn deploy bằng `git pull`. |
| D3 | Chỉ có **một** repo của module: repo private của team XECA. **Không** tạo repo bản sao ở `liberico-ai`. | PR cập nhật phiên bản trên Lilog đã hiện toàn bộ diff, đủ để duyệt. Không cần workflow `sync`. |
| D4 | Máy deploy (máy chạy script cập nhật) có quyền đọc repo của team XECA. Repo đặt ở đâu không quan trọng. | Không tốn seat trong `liberico-ai`. |
| D5 | Team XECA chạy và test **ở máy riêng** bằng mã nguồn `xeca-khovan` với một config khác, giả lập Lilog (§4.8). **Nghiệm thu** trên **LAB** (`btnet-core.lab.liberico.com.vn`) bằng tag `-rc`. | `xeca-khovan` là bản clone của Lilog, có cùng lõi, `warehouse` và `transport`, nên không cần cấp mã nguồn Lilog. LAB là nơi duy nhất chạy đúng code Lilog thật. |
| D6 | Code của module **nằm ngoài** gói vẫn thuộc Lilog: `warehouse` (`close_shortage`, `o_cancel`) và `transport` (`providers/xeca.js`, `tp.order.wh.permissions()`, phần XECA trong `tp.dispatch`, `tp.order`, `dispatch-queries`). | Team XECA cần thay đổi ở đây thì gửi yêu cầu cho đội Lilog (§7.3). |

## 3. Hiện trạng: chỗ nào đang phụ thuộc đường dẫn `modules/`

| Nơi | Phụ thuộc |
|---|---|
| `core/module.js:47`, `:78` | `require('../modules/' + tên)`. Model nạp theo `path.join(_path, 'models', m)` |
| `core/index.js:72`, `core/lib/view.js:124` | View của module tìm theo mẫu `modules/:module/views` |
| `scripts/setup.js` (5 chỗ), `golive.js`, `fix_data.js`, `update_enum.js`, `mro.js`, `mro_pull_product.js`, `seed_customer_saleman.js` | `path.join('../modules', module)` để nạp model và module |
| `migrations/1793100000001_integ-xeca.js:54` | `require('../modules/integ-xeca/lib/indexes')` |
| `integ-xeca/index.js:88` | `require('../transport')`: dùng `nav.build`, `name` |
| `integ-xeca/lib/create-request.js:13-14` | `require('../../warehouse/auth')`, `require('../../transport/auth')`: chỉ dùng mã quyền |
| `integ-xeca/scripts/setup-xeca.js:324` | `require('../../../config')` |
| `integ-xeca/test/test_provider.js`, `test_request.js` | Gián tiếp cần `template-core`, `warehouse/auth`, `transport/auth` |
| `scripts/update.sh` (deploy prod) | Chỉ `git pull` + `pm2 reload`, **không có `npm install`** |

## 4. Thiết kế

### 4.1 Lõi Lilog: tìm đường dẫn module

**Tạo mới `core/lib/module-path.js`.** Đây là nơi duy nhất quy định đường dẫn module:

```js
resolve(entry)          // mục trong config.modules → thư mục tuyệt đối của module
moduleName(entry)       // '@liberico-ai/integ-xeca' → 'integ-xeca'; 'transport' → 'transport'
viewsDir(name)          // thư mục views theo tên ngắn (phần trước ':' trong res.render)
modelPath(entry, model)
verifyExport(entry, mod)
packaged(entries)       // cho GET /version
```

**Quy ước của mục trong `config.modules`** — chỉ có 2 dạng:

| Mục | Nạp từ | Tên ngắn |
|---|---|---|
| `transport`, `website/admin` | `modules/<tên>` (như hiện nay) | chính nó |
| `@liberico-ai/integ-xeca` | gói npm đúng tên đó (`require.resolve('<gói>/package.json')`) | phần sau `/`: `integ-xeca` |

- Mục bắt đầu bằng `@` **phải** là tên gói npm có scope (`@scope/tên`). Không nhận dạng không có scope, không có tiền tố nào khác. Nếu sau này cần thêm dạng mới thì thêm được mà không ảnh hưởng mục cũ.
- **Tên gói = `@<scope>/<id module>`.** Tên ngắn dùng cho tên view (`integ-xeca:links`), registry và `setup.js --module`. Vì vậy `core/module.js` kiểm tra `id` mà gói export ra phải trùng tên ngắn (`verifyExport`).

**Báo lỗi ngay khi khởi động, không tự chọn:**
- gói `@x/integ-xeca` trong khi vẫn còn `modules/integ-xeca`, vì bản cũ còn sót sẽ chạy nhầm;
- hai mục ra cùng tên ngắn (`integ-xeca` và `@x/integ-xeca`);
- gói đã khai mà chưa cài;
- `id` export ra lệch với tên gói.

**Cách dùng:**
- `core/module.js`, `core/lib/view.js` và mọi script trong §3 chuyển sang dùng `module-path`. Tìm và thay hết các chỗ còn `'../modules'` và `"../modules"`. Gồm cả 2 script `modules/loyalty/scripts/` tự ghép đường dẫn `modules/`.
- `setup.js --module` và `setup.js install` nhận cả tên ngắn lẫn nguyên mục: `integ-xeca` hoặc `@liberico-ai/integ-xeca`.
- `delete require.cache[...]` trong `core/module.js` (để nạp lại code nóng) dùng đường dẫn đã tìm được ở trên.
- **Khi chuyển sang gói (P2):** config trên LAB và prod đổi `'integ-xeca'` thành `'@liberico-ai/integ-xeca'` **cùng lúc** với lần deploy đó. Lệch nhau thì server không khởi động được: còn `modules/integ-xeca` thì báo trùng, chưa cài gói thì báo chưa cài.

### 4.2 Lõi Lilog: lấy module khác qua registry

- `core/module.js` lưu mọi module đã nạp vào registry và export qua `template-core`:
  ```js
  require('template-core').modules.get('transport')   // → object export của modules/transport/index.js
  ```
- Module trong gói **chỉ được** lấy module khác qua registry, không `require` theo đường dẫn tương đối ra ngoài gói.
- Lấy **lúc chạy**, không lấy lúc `require` file. Module được nạp theo thứ tự `config.modules`, nên lúc `require` thì `transport` có thể chưa có trong registry.
- `module.loaded(app)` vẫn chạy như cũ.

### 4.3 Sửa trong module

| File | Sửa |
|---|---|
| `package.json` (mới) | `name: @liberico-ai/integ-xeca`, `version`, `private: true`, `main: index.js`.<br>**`peerDependencies`**: `template-core`, `ajv`, `argon2`, `axios`, `express-rate-limit`, `moment`, `pg`, `yargs`, cùng dải phiên bản Lilog đang dùng. `yargs` là peer **tuỳ chọn** (`peerDependenciesMeta`), vì chỉ script CLI `setup-xeca.js` dùng. Ở Lilog, `yargs` nằm trong `devDependencies`. Khai peer chứ không phải dependency thường, để npm không cài bản thứ hai. Có hai bản `template-core` thì model, quyền và provider đăng ký vào bản khác, module hỏng mà không báo lỗi rõ.<br>`scripts.test`: `node --test test/*.js`. Chạy trong một host đã nạp gói: Lilog, hoặc `xeca-khovan` giả lập Lilog (§4.8). |
| `index.js:88` | `modTransport` lấy qua `core.modules.get('transport')` bên trong middleware |
| `lib/create-request.js:13-14` | Mã quyền lấy qua `core.modules.get('warehouse' / 'transport').permissions`, lấy lúc gọi hàm |
| `scripts/setup-xeca.js:324` | Nhận `--config <file>`. Mặc định `path.resolve('config')`, tức chạy từ thư mục gốc Lilog. Cập nhật lại phần hướng dẫn chạy trong file |
| `migrations/` (mới, ban đầu trống) | Migration cho bảng của module từ nay nằm ở đây (§4.5) |
| `README.md` | Thêm: cách chạy test, quy ước tag, quy trình cập nhật (§6), ranh giới với Lilog (D6) |
| `CHANGELOG.md` (mới) | Mỗi tag ghi thay đổi. Ghi rõ nếu có migration hoặc thay đổi cấu hình |

### 4.4 Lilog dùng gói

- `packages/integ-xeca/`: mã nguồn **đúng một tag**, kèm file `SOURCE`:
  ```
  repo=<URL repo của team XECA>
  tag=v1.0.0
  commit=<sha>
  imported_at=2026-..-..
  ```
- `package.json`: `"@liberico-ai/integ-xeca": "file:packages/integ-xeca"`.
- `config.modules` (config trên từng server, gồm cả `config/dev.js`): `'integ-xeca'` → `'@liberico-ai/integ-xeca'`, cùng vị trí (sau `transport`, trước `nofrontend`).
- Code đang so `config.modules` theo tên phải so theo tên ngắn (`modulePath.matches`), ví dụ phần kiểm tra trong `setup-xeca.js`.
- `.gitignore`: thêm `packages/integ-xeca/node_modules/`.
- Xoá `modules/integ-xeca/`.
- `migrations/1793100000001_integ-xeca.js:54`: đổi đường dẫn thành `require('@liberico-ai/integ-xeca/lib/indexes')`. Tên file migration giữ nguyên. Đây chỉ là đổi đường dẫn `require`, không đổi DDL.
- **`/version`** trả thêm `modules: {"integ-xeca": {version, tag, commit}}`, đọc từ `SOURCE`. Nhờ đó team XECA tự kiểm tra được LAB đang chạy bản nào.
- Docker: `Dockerfile` đã `COPY packages` trước `npm install`, nên **không phải sửa**.
- Dev: lệnh `supervisor -w` thêm `packages/integ-xeca`. Không theo dõi cả `packages/`, vì trong đó có thư viện `aspose` rất nặng.
- `eslint.config.js`: đổi `'packages/**'` thành `'packages/*'` và thêm `'!packages/integ-xeca/'`. Các thư viện khác trong `packages/` vẫn bị bỏ qua, riêng gói vẫn được lint.
- `package-lock.json`: thêm liên kết `node_modules/@liberico-ai/integ-xeca` → `packages/integ-xeca` (`link: true`). Không có thư viện lồng trong gói, phiên bản và nguồn của mọi thư viện khác không đổi. Riêng cây `yargs` (khoảng 25 thư viện) đổi cờ `dev` → `devOptional`, nên `npm install --omit=dev` sẽ cài cả cây này. Chỉ đổi một lần, vô hại.

### 4.5 Migration cho bảng của module

- Team XECA tạo migration trong `migrations/` của gói. Tên file theo đúng quy tắc của Lilog: tiền tố là thời điểm tạo tính bằng ms, kebab-case, idempotent (`IF NOT EXISTS`), chỉ DDL, **không vá dữ liệu**.
- Script cập nhật (§4.6) chép migration **mới** sang `migrations/` của Lilog. Nếu Lilog đã có file trùng tên mà nội dung khác thì dừng.
- Migration cần code của module thì `require` theo tên gói, không theo đường dẫn tương đối.
- 3 migration XECA đã có (`1793100000001..3`) giữ nguyên trong Lilog.

### 4.6 `scripts/bump-integ-xeca.sh <tag>` (Lilog, mới)

1. Kiểm tra đang ở nhánh `feature/` hoặc `fix/` và cây làm việc sạch.
2. `git fetch` tag từ repo của team XECA vào một bản clone tạm. URL repo lấy từ `SOURCE`, có thể ghi đè bằng biến `INTEG_XECA_REPO`. Quyền đọc dùng cấu hình git / ssh sẵn có của máy deploy.
3. **Kiểm tra sửa nóng:** so `packages/integ-xeca/` với bản `git archive` của commit ghi trong `SOURCE`. Nếu khác thì in diff và dừng. Phải gửi bản vá cho team XECA trước (§7.2), hoặc chạy lại với `--force` nếu chấp nhận bỏ phần sửa.
4. Xoá thư mục cũ, giải nén `git archive <tag>`, ghi lại `SOURCE`.
5. Chép migration mới theo §4.5.
6. So `peerDependencies` của gói với `package.json` của Lilog. Nếu thiếu hoặc lệch dải phiên bản thì báo. Thêm dependency vào Lilog vẫn cần duyệt như thường.
7. Chạy `npm install`, rồi `node --test packages/integ-xeca/test/*.js` và `npx eslint packages/integ-xeca/`.
8. In tóm tắt: tag, commit, số file đổi, migration mới, đoạn `CHANGELOG`. **Không tự commit.**

### 4.7 `scripts/update.sh` (deploy prod)

- Trước `git pull`, ghi lại `OLD=$(git rev-parse HEAD)`.
- Sau `git pull`: nếu `package.json` hoặc `package-lock.json` khác giữa `OLD` và `HEAD` thì chạy `npm install --omit=dev`.
- Lần đầu chuyển sang gói **bắt buộc** chạy bước này, để npm tạo symlink trong `node_modules` cho dependency `file:`. Những lần cập nhật sau chỉ đổi file trong `packages/`, `git pull` là đủ.
- Không sửa `deploy.py`.

### 4.8 Môi trường local của team XECA: `xeca-khovan` giả lập Lilog

`xeca-khovan` là bản clone của Lilog. Cùng một mã nguồn chạy được 2 tiến trình:

| Tiến trình | Config | `config.modules` | DB | Redis | Cổng |
|---|---|---|---|---|---|
| XECA Kho vận | **`config/xeca-test.js`** (mới, mẫu `config/xeca-test.template.js`) | như hiện nay (có `xeca-khovan`) | `xeca_khovan_test` | `xk-redis` (6392) | 3413 |
| Lilog giả lập | **`config/lilog-sim.js`** (mới, mẫu `config/lilog-sim.template.js`) | `assets`, `system`, `portal`, `product`, `warehouse`, `transport`, `route`, `api`, `@liberico-ai/integ-xeca`, `nofrontend`. **Không có** `xeca-khovan`. `route` vì gói `LEFT JOIN rt_customer_ext` khi chọn điểm nhận chặng 2 | `lilog_sim_test` | `xk-redis-sim` (6393). Redis **riêng**, vì pub/sub không tách theo số DB | **3417** (3407 trùng Lilog dev) |

- Gói là bản clone repo của team XECA, đặt **trong** `packages/integ-xeca/` (gitignored), rồi `scripts/lilog-sim.sh link` tạo `node_modules/@liberico-ai/integ-xeca` → `packages/integ-xeca`. Gói nằm ngoài cây thư mục thì Node không tìm thấy `template-core` của host. Không dùng `--preserve-symlinks`, vì lõi sẽ bị nạp hai lần.
- Hai tiến trình nói chuyện với nhau như trên LAB. `scripts/lilog-sim.sh connect <tài khoản XECA> <mk>` ghi provider ở hai DB:
  - `xeca-khovan` của Lilog giả lập trỏ sang `http://127.0.0.1:3413`;
  - `xeca-lilog-btcom` của XECA dùng `mode: http`, trỏ sang `http://127.0.0.1:3417/integ/xeca/xeca-khovan/events`.
- Cookie phiên của hai tiến trình phải khác tên (XECA đã dùng `xk.sid`).
- DB của cả hai **phải** có tên kết thúc bằng `_test` và nằm ở máy local. Không trỏ vào DB dùng chung `db.lab.liberico.com.vn`. Mọi script đều kiểm tra điều này.
- **Script** (`scripts/lilog-sim.sh`):
  - `check`, `link`;
  - `init-db`: tạo DB, `pg_trgm`, sync bảng, `install` các module, admin;
  - `seed`: dữ liệu mẫu (`scripts/xk/lilog-sim-seed.js`);
  - `setup-xeca`, `connect`, `start`;
  - `smoke`: tạo 1 yêu cầu chặng 1 qua HTTP rồi kiểm XECA đã nhận;
  - `test`.
- Hướng dẫn cho team XECA: `docs/xeca/HUONG_DAN_TEST_INTEG_XECA.md`.

**Để giả lập chạy đúng, `xeca-khovan` cần thêm:**
1. Phần sửa lõi ở P1 (`module-path`, registry, view). Nếu thiếu thì không nạp được gói.
2. **Chỉ** các phần Lilog đã sửa cho XECA trong `warehouse` / `transport`, lấy đúng từ 2 commit Lilog `3b387dd0` và `86b9865f`, và chỉ thêm mới:
   - `wh.inventory.close_shortage` và quyền `wh_inv_close_shortage`;
   - bản sửa `o_cancel`;
   - `transport/providers/xeca.js`;
   - `tp.order.wh.permissions()`;
   - `tp.order._count_active_wh_links` (vận đơn đã huỷ không khoá dòng phiếu).

   **Không** đồng bộ nguyên `warehouse` / `transport` từ Lilog. Server XECA nạp hai module này, nhưng khi deploy chỉ đồng bộ bảng `kv_*`. Kéo theo 20 commit của Lilog (bảng `tp_device`, `tp_statement`…) thì XECA có thể lỗi vì thiếu bảng hoặc cột. Các phần thêm ở trên chỉ gói dùng. Module `xeca-khovan` không gọi tới, nên không trái ADR XK-0002 (XECA không giữ sổ tồn).

**Đã chạy thử (26/11/2026):**
- Chặng 1 trọn b1 → b12, qua HTTP giữa hai tiến trình: `ingest`, `accepted`, *Xuất kho XECA* (FEFO) + `stock_shipped`, *In tờ khai*, `picked_up`, `handed_over`, `stocked_in`. Giả lập nhập vào SN-01, giữ đúng lô gốc.
- Chặng 2 chưa chạy tự động.

**Giới hạn:** `warehouse` / `transport` của `xeca-khovan` có thể cũ hơn của Lilog. Test đạt ở máy local **chưa phải** là nghiệm thu. Lên prod chỉ khi bản `-rc` đã đạt trên LAB (§6).

## 5. Kế hoạch thực hiện

**P1 — Lõi Lilog** (nhánh `feature/core-module-package`, không đụng `integ-xeca`)
1. `core/lib/module-path.js` + registry `core.modules`. Sửa `core/module.js`, `core/lib/view.js`, `core/index.js:72`.
2. Chuyển các script trong §3 sang `module-path`.
3. Thêm trường `modules` cho `/version`. Sửa `update.sh` theo §4.7.
4. Viết test cho phần này (§8). Deploy LAB, rồi prod. Mọi module vẫn ở `modules/`, nên không được có thay đổi hành vi nào.
5. Đưa cùng phần sửa lõi sang `xeca-khovan`. Hai repo có chung loader, nên chép được gần như nguyên vẹn.

**P2 — Chuyển module thành gói** (nhánh `feature/integ-xeca-package`)
1. Sửa module **ngay trong** `modules/integ-xeca/` theo §4.3. Test và LAB vẫn chạy như cũ. Merge.
2. Tách lịch sử `modules/integ-xeca` thành repo riêng (`git filter-branch --subdirectory-filter modules/integ-xeca` trên một bản clone; máy dev không có `git subtree`). Đổi tác giả trong lịch sử bằng `git filter-repo --mailmap` nếu cần. Đẩy lên repo của team XECA làm `main`, tag `v1.0.0`.
3. Xoá `modules/integ-xeca/`, chạy `bump-integ-xeca.sh v1.0.0`, sửa đường dẫn trong migration theo §4.4.
4. Đổi `config.modules` trên LAB thành `@liberico-ai/integ-xeca` đúng lúc deploy, rồi chạy kiểm thử §8.2. Sau đó đổi config prod cùng lúc với lần deploy prod.

**P3 — Bàn giao**
1. Team XECA tạo repo private. Cấp quyền đọc cho máy deploy.
2. Dựng môi trường giả lập Lilog trong `xeca-khovan` (§4.8):
   - đưa các phần sửa D6 sang;
   - thêm `config/lilog-sim.template.js`;
   - viết hướng dẫn chạy 2 tiến trình trong README của gói.
3. Tài khoản Lilog trên LAB cho team XECA: chỉ quyền `integ_xeca_*` và quyền kho / vận đơn cần cho luồng thử. **Không** cấp `ALL_STORER` / `ALL_WAREHOUSE`.
4. Cập nhật CLAUDE.md:
   - của Lilog: bảng 3 repo, đường dẫn module, lệnh test, quy trình §6;
   - của `xeca-khovan`: chế độ giả lập Lilog, bỏ chỗ nhắc tới `modules/integ-xeca` của Lilog.

## 6. Quy trình cập nhật khi đã ổn định

```
Team XECA: sửa + test trên giả lập Lilog (§4.8) → PR nội bộ → merge → tag vX.Y.Z-rc.N → báo Maintainer Lilog
Maintainer Lilog: bump-integ-xeca.sh vX.Y.Z-rc.N trên feature/bump-integ-xeca-vX.Y.Z
             → merge dev → tự deploy LAB (deploy.yml) → kiểm tra /version
Team XECA: thử trên LAB → báo đạt, hoặc sửa rồi gửi rc tiếp
Team XECA: tag vX.Y.Z (cùng commit với rc đã đạt)
Maintainer Lilog: bump vX.Y.Z → PR → Arch Lead duyệt → merge prod → deploy.py
```

- Version theo semver. Tăng major khi đổi payload, sự kiện, cấu hình provider, hoặc khi cần Lilog sửa ở ngoài gói.
- Lên prod chỉ bằng tag chính thức (không phải `-rc`). Theo quy định, nhánh `dev` không merge vào `prod`: lên prod thì merge nhánh `feature/bump-...`.

## 7. Ranh giới và trường hợp đặc biệt

### 7.1 Lilog thay đổi lõi hoặc module mà gói đang dùng
Đội Lilog giữ tương thích cho các API mà gói dùng: `template-core` (`models`, `services/providers`, `modules`), quyền và `nav` của `transport` / `warehouse`. Sắp đổi những API này thì báo team XECA trước ít nhất 1 phiên bản.

### 7.2 Sửa nóng trên prod
Chỉ làm khi sự cố prod mà team XECA chưa kịp xử lý:
1. Maintainer Lilog sửa trực tiếp trong `packages/integ-xeca/` trên nhánh `hotfix/...`.
2. Gửi bản vá (`git diff`) cho team XECA. Họ đưa vào repo của họ và ra tag mới.
3. Script cập nhật (bước 3 của §4.6) sẽ dừng cho tới khi tag mới chứa bản vá.

### 7.3 Team XECA cần thay đổi ngoài gói
Ví dụ một method mới trong `warehouse` / `transport`, hoặc một quyền mới:
1. Team XECA gửi yêu cầu cho đội Lilog.
2. Lilog làm, giữ tương thích với bản module hiện tại, rồi deploy trước.
3. Đội Lilog đưa cùng thay đổi đó sang `xeca-khovan`, để giả lập vẫn khớp với Lilog (§4.8).
4. Sau đó mới đưa bản module dùng thay đổi đó vào.

### 7.4 Tài liệu HDSD
Bên nào sửa code thì bên đó cập nhật HDSD tương ứng, trong cùng phiên bản:
- **Team XECA:** thay đổi trong gói → cập nhật `HDSD_Lilog_BTCOM_Module_XECA` và ghi vào `CHANGELOG`.
- **Đội Lilog:** thay đổi ngoài gói (D6, §7.3) → cập nhật HDSD phần Lilog.

## 8. Kiểm thử và tiêu chí nghiệm thu

### 8.1 Tự động
- `module-path`:
  - `@scope/tên` → thư mục gói đã cài; mục thường → `modules/<tên>`;
  - tên ngắn đúng; `matches` nhận cả tên ngắn lẫn nguyên mục;
  - từ chối mục bắt đầu bằng `@` mà không có dạng `@scope/tên`;
  - báo lỗi khi gói và `modules/<tên>` cùng tồn tại, khi hai mục cùng tên ngắn, khi gói chưa cài, và khi `id` export ra lệch tên gói.
- View: `res.render('integ-xeca:links')` tìm đúng file trong gói. Module trong `modules/` vẫn render như cũ.
- Registry: `core.modules.get('transport')` trả đúng object. Tên không tồn tại thì trả `undefined`.
- Gói: toàn bộ test hiện có đạt khi chạy trong Lilog, và cả trong `xeca-khovan` giả lập Lilog.
- Giả lập (§4.8): 2 tiến trình chạy cùng lúc ở máy local, hết luồng §8.2 đi qua `mode: http` thật giữa hai bên.
- `bump-integ-xeca.sh`:
  - phát hiện sửa nóng;
  - phát hiện migration trùng tên khác nội dung;
  - phát hiện `peerDependencies` lệch.

### 8.2 Trên LAB và prod
- `npm ls template-core` chỉ ra **một** bản. `docker build` chạy được với `Dockerfile` hiện tại.
- `node scripts/setup.js db --sync --module integ-xeca --dryrun` không có thay đổi nào.
- `npm run migrate -- --dry-run` không còn migration nào chờ chạy.
- `/version` trả đúng tag và commit của gói.
- Chạy hết luồng trên LAB:
  1. Tạo yêu cầu XECA → worker `xeca-push` đẩy đi;
  2. Webhook `accepted` → `picked_up` (ship) → `stocked_in` (receive) đều xử lý, inbox ở trạng thái `done`;
  3. Các màn Kho trung chuyển, Vận đơn gửi XECA, Đề xuất đổi lô mở được.
- Prod: lần `update.sh` đầu tiên có chạy `npm install`. Những lần sau, nếu không đổi `package-lock.json` thì không chạy.
- **Không** chạy test tích hợp, `setup.js db --init/--drop` hay script ghi dữ liệu lên DB dùng chung khi chưa được duyệt (CLAUDE.md, sự cố 29/09/2026).

## 9. Rủi ro và việc còn mở

| # | Nội dung | Xử lý |
|---|---|---|
| R1 | Team XECA xoá repo hoặc ngừng hợp tác → mất lịch sử commit chi tiết | Lilog vẫn giữ code của mọi phiên bản đã đưa vào. Maintainer Lilog định kỳ `git bundle` repo của họ ra lưu. |
| R2 | npm cài thêm bản thứ hai của dependency cho gói `file:` | Dùng `peerDependencies` (§4.3) và kiểm tra bằng `npm ls` (§8.2). Ghi lại phiên bản npm dùng trên prod. |
| R3 | Lõi Lilog đổi làm gói hỏng | §7.1. Test của gói chạy cả trong Lilog qua `bump-integ-xeca.sh`. |
| R4 | LAB dùng chung, nên các lần thử của team XECA có thể đụng dữ liệu của người khác | Dùng chủ hàng / kho riêng cho việc thử, nếu cần. Chốt với đội Lilog trước P3. |
| R5 | `warehouse` / `transport` của `xeca-khovan` dần lệch với Lilog → test ở máy local đạt nhưng trên LAB hỏng | Nghiệm thu bắt buộc trên LAB (§6). Thay đổi ngoài gói phải đưa sang cả hai repo (§7.3). Khi lệch nhiều thì đồng bộ `warehouse` / `transport` của `xeca-khovan` từ Lilog. |
