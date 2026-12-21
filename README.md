# Hệ thống Giám sát Dữ liệu Khí thải Autoflame (1 Lò hơi)

Giao diện web và backend Node.js/Express giám sát trực tuyến dữ liệu khí thải cho 1 lò hơi (`LH-01`) tích hợp chuỗi thiết bị **Autoflame Mk8 · EGA EVO · DTI · GL.iNet GL-X3000 5G** trên nền tảng **Render + Turso (libSQL)**.

## Các phân hệ chính

1. **Tổng quan**: Thẻ trạng thái lò `LH-01` (Online/Offline, đang đốt/dừng, tải %, số cảnh báo, 4 chỉ số `O₂`, `CO`, `NOx`, nhiệt độ khói). Tự động cập nhật *"cập nhật cách đây X giây"*; nếu quá 60 giây sẽ làm mờ thẻ và gắn nhãn **Mất dữ liệu**.
2. **Chi tiết trực tiếp**: 6 đồng hồ đo (`O₂`, `CO`, `NOx`, `SO₂`, nhiệt độ khói, hiệu suất đốt), biểu đồ xu hướng `1 giờ / 8 giờ / 24 giờ / 7 ngày` kèm đường giới hạn cảnh báo, và trạng thái đầu đốt Autoflame Mk8 (tải %, servo nhiên liệu/gió, mã lỗi, lockout).
3. **Lịch sử & phân tích**: Chọn đa tham số, khoảng thời gian, độ gộp (`1 phút / 15 phút / 1 giờ`), chuyển đổi đơn vị `ppm ↔ mg/Nm³`, quy đổi `O₂` chuẩn, xuất **CSV** và **Excel (.xlsx)**.
4. **Cảnh báo**: Danh sách đang mở/đã đóng (bao gồm cảnh báo hệ thống mất kết nối DTI, mất 5G, giá trị đứng yên bất thường), xác nhận Ack kèm tên người xử lý, cấu hình ngưỡng thiết bị, và gửi thông báo qua Webhook (**Email / Telegram / Zalo OA**).
5. **Báo cáo**: Tổng hợp ngày/tháng (trung bình, min, max, tỷ lệ vượt ngưỡng, tỷ lệ dữ liệu hợp lệ) và xuất **PDF** trực tiếp.
6. **Thiết bị & hiệu chuẩn**: Trạng thái Collector, Router GL.iNet GL-X3000, DTI, EGA EVO, tuổi thọ cell cảm biến và lịch sử bảo trì/hiệu chuẩn.
7. **Quản trị**: Người dùng & phân quyền (`Admin`, `Vận hành`, `Chỉ xem`), thông tin kết nối Turso/Ingest và nhật ký thao tác (Audit log).

## Triển khai lên Render + Turso

### 1. Tạo database trên Turso
1. Đăng nhập [Turso](https://turso.tech) và tạo một database mới (ví dụ `autoflame-emissions`).
2. Sao chép **Database URL** (`libsql://...`) và tạo **Auth Token**.

### 2. Đẩy mã nguồn lên GitHub
Sử dụng nút **GitHub** trong AI Studio (hoặc `git push`) để đưa toàn bộ thư mục dự án lên repository của bạn. File `.gitignore` đã loại trừ `node_modules/`, `dist/`, `.env*`, và file SQLite cục bộ trong `data/`.

### 3. Tạo Web Service trên Render
- Vào [Render Dashboard](https://dashboard.render.com) → **New → Blueprint** (chọn repo vừa push để tự động đọc file `render.yaml`) **hoặc** tạo **Web Service**:
  - **Runtime**: `Node`
  - **Build Command**: `npm install --include=dev && npm run build`
  - **Start Command**: `npm start`
- Khai báo các biến môi trường (Environment Variables):
  - `NODE_ENV` = `production`
  - `TURSO_DATABASE_URL` = `libsql://your-db-org.turso.io`
  - `TURSO_AUTH_TOKEN` = `<token của bạn>`
  - `ADMIN_PASSCODE` = `<mật khẩu quản trị ban đầu>` (tùy chọn — nếu để trống, bạn có thể bấm **Thiết lập Admin** ngay trên web lần đầu mở)
  - `INGEST_API_KEY` = `<khóa bí mật cho bộ collector>`
  - `ENABLE_SIMULATOR` = `false` (khi đã nhận dữ liệu thật từ collector qua `POST /api/ingest`)
  - `RETENTION_DAYS` = `90` (số ngày lưu dữ liệu thô trước khi tự động gộp vào `telemetry_hourly`)

## Đẩy dữ liệu thật từ hiện trường (GL.iNet GL-X3000 → Render)

Gửi HTTP `POST` tới `https://<your-render-app>.onrender.com/api/ingest` (hoặc `/api/ingest/batch` với `{ "records": [...] }` tối đa 500 bản ghi khi router gửi lại hàng đợi mất sóng 5G) với header:

```
Authorization: Bearer <INGEST_API_KEY>
Content-Type: application/json
```

Payload mẫu:

```json
{
  "boilerId": "b-lh01",
  "o2Pct": 3.4,
  "coPpm": 28.5,
  "noxPpm": 54.0,
  "so2Ppm": 4.2,
  "flueTempC": 162.5,
  "efficiencyPct": 92.4,
  "loadPct": 74.0,
  "fuelServoPct": 68.2,
  "airServoPct": 71.4,
  "errorCode": "00",
  "lockout": false,
  "dtiLatencyMs": 18,
  "routerRsrpDbm": -78,
  "activeSim": "SIM1"
}
```

Kiểm tra sức khỏe dịch vụ & độ trễ Turso tại `GET /api/health`.

## Chạy thử cục bộ

```bash
npm install
npm run dev
```

Nếu chưa thiết lập `TURSO_DATABASE_URL`, ứng dụng sẽ tự động tạo file SQLite cục bộ tại `./data/emissions.db` (tương thích 100% schema với Turso) để chạy thử ngay.
