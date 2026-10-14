# ADR XK-0008 — Gateway API dùng chung thay Ingress cho domain XECA trên GKE

- **Trạng thái:** Proposed (người dùng chọn phương án dùng chung 14/10/2026; chờ Arch Lead)
- **Ngày:** 2026-10-14
- **Người duyệt:** Arch Lead
- **Liên quan:** SPEC-trien-khai-gcp, `deploy/gcp/gateway/`

## Bối cảnh

- Cụm `xeca-prd-gke` đang có 3 Ingress của hệ nhà xe (3 IP, 3 load balancer), chứng chỉ rải rác: ManagedCertificate từng domain (tối đa 15 mỗi proxy, nhiều cái hỏng vĩnh viễn) và certificate map `xeca` (wildcard `star-xeca`).
- `khovan.xeca.vn` chạy ở namespace riêng `xeca-khovan`. Ingress không trỏ được sang Service ở namespace khác, nên theo Ingress thì phải dựng LB và IP thứ tư.
- API Ingress của Kubernetes đã đóng băng; Gateway API là hướng thay thế. Ingress GKE (`gce`) vẫn được hỗ trợ.
- Cụm **chưa bật** Gateway API.

## Quyết định

1. Bật Gateway API trên cụm (`--gateway-api=standard`). Chỉ cài CRD + GatewayClass, không tạo lại node.
2. Một **Gateway dùng chung `xeca`** trong namespace hạ tầng **`xeca-gateway`**:
   - class `gke-l7-global-external-managed` (global external Application LB);
   - IP tĩnh global **`xeca-gateway`**;
   - chứng chỉ qua Certificate Manager map **`xeca-gateway`** (annotation `networking.gke.io/certmap`), không dùng ManagedCertificate;
   - listener `https` (443) nhận `HTTPRoute` từ namespace có nhãn **`xeca.vn/gateway-access: "true"`**; listener `http` (80) chỉ dùng cho route chuyển hướng HTTPS trong chính `xeca-gateway`.
3. Mỗi hệ thống tự khai `HTTPRoute` trong namespace của mình. **`khovan.xeca.vn` là route đầu tiên.**
4. `khovan.xeca.vn` dùng lại chứng chỉ wildcard **`star-xeca`** (Google quản lý, tự gia hạn) qua một entry trong map `xeca-gateway` — không cấp chứng chỉ mới.
5. Health check và timeout khai bằng `HealthCheckPolicy` / `GCPBackendPolicy` ở namespace của dịch vụ.
6. Ingress của hệ nhà xe **giữ nguyên**. Chuyển dần sang Gateway này là việc riêng, có kế hoạch riêng (gom 3 LB về 1).

## Hệ quả

- Kho vận không cần ManagedCertificate, không phải để DNS only chờ cấp chứng chỉ; bật proxy Cloudflare được.
- Chi phí lúc đầu tương đương một Ingress (thêm 1 LB). Lợi về chi phí và quản lý đến khi các Ingress nhà xe chuyển sang.
- Gateway là tài nguyên dùng chung: **sửa `deploy/gcp/gateway/` cần Arch Lead duyệt**; nhóm dịch vụ chỉ sửa `HTTPRoute` và policy của mình.
- Namespace muốn gắn route phải được gắn nhãn `xeca.vn/gateway-access: "true"` — chặn namespace lạ tự giành domain.
- Gateway loại global external managed (Envoy) khác loại "classic" của Ingress GKE hiện tại; khi chuyển nhà xe sang cần thử lại hành vi (header, timeout, websocket).
