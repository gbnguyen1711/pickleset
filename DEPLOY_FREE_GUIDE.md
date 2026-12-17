# Hướng dẫn Deploy PickleSet Miễn Phí (0đ/tháng)

Kiến trúc miễn phí gồm 3 mảnh:
- **Database PostgreSQL:** [Neon](https://neon.tech) (Region Singapore — Free tier)
- **Backend Java 21:** [Render](https://render.com) (Docker Web Service — Region Singapore — Free tier)
- **Frontend React/Vite:** [Vercel](https://vercel.com) (CDN toàn cầu — Free tier)

---

## Bước 1: Đẩy code lên GitHub

1. Tạo 1 repository mới (Private hay Public đều được) trên [github.com/new](https://github.com/new), đặt tên ví dụ `pickleset`.
2. Mở PowerShell tại thư mục dự án `c:\Users\Admin\Documents\PickleSet` và chạy:

```powershell
git init
git add .
git commit -m "Prepare PickleSet for free deployment"
git branch -M main
git remote add origin https://github.com/<TEN_GITHUB_CUA_BAN>/pickleset.git
git push -u origin main
```

---

## Bước 2: Tạo Database PostgreSQL miễn phí trên Neon

1. Đăng nhập [neon.tech](https://neon.tech) (bằng GitHub cho nhanh).
2. Bấm **New Project**:
   - **Project name:** `pickleset`
   - **Postgres version:** `16` (hoặc `17`)
   - **Region:** chọn **AWS Asia Pacific (Singapore)** để gần Việt Nam nhất.
3. Sau khi tạo xong, bấm **Connect** → chuyển tab **Java / JDBC** (hoặc nhìn chuỗi connection string):
   - Bạn sẽ thấy 3 thông tin để dán vào Render ở Bước 3:
     - `DB_URL`: có dạng `jdbc:postgresql://ep-xxxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
       *(Lưu ý: Bắt buộc bắt đầu bằng `jdbc:postgresql://`, KHÔNG copy nguyên chuỗi `postgresql://user:pass@...`)*
     - `DB_USER`: ví dụ `neondb_owner`
     - `DB_PASSWORD`: chuỗi mật khẩu Neon cấp
4. Không cần tự tạo bảng — khi Backend khởi động, **Flyway (`V1`–`V6`) sẽ tự động tạo toàn bộ bảng và dữ liệu cấu hình ban đầu**.

---

## Bước 3: Deploy Backend lên Render (Free Docker)

1. Đăng nhập [dashboard.render.com](https://dashboard.render.com) bằng GitHub.
2. Bấm **New +** → chọn **Blueprint** → chọn repo `pickleset` (Render tự đọc file `render.yaml` đã cấu hình sẵn **Singapore**, **Docker**, **Free**, health check `/api/public/health`).
   - *(Hoặc nếu tạo thủ công: chọn **Web Service** → Runtime: **Docker** → Root Directory: `backend` → Region: **Singapore** → Plan: **Free** → Health Check Path: `/api/public/health`)*
3. Điền các biến môi trường (**Environment Variables**):
   - `DB_URL` = `jdbc:postgresql://ep-xxxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
   - `DB_USER` = `<user từ Neon>`
   - `DB_PASSWORD` = `<password từ Neon>`
   - `JWT_SECRET` = *(Blueprint tự sinh ngẫu nhiên 32+ ký tự; nếu tạo tay thì tự điền chuỗi ngẫu nhiên dài ≥ 32 ký tự)*
   - `CORS_ORIGINS` = tạm điền `http://localhost:5173` (lát có link Vercel ở Bước 4 sẽ quay lại đổi)
   - `SUPER_ADMIN_EMAILS` = `zzzhunter888@gmail.com`
4. Bấm **Apply / Create Web Service** và chờ ~3–5 phút để Render build Docker image lần đầu.
5. Khi thấy trạng thái **Live**, copy URL Backend (dạng `https://pickleset-backend.onrender.com`).
   - Kiểm tra nhanh bằng cách mở: `https://pickleset-backend.onrender.com/api/public/health` → thấy `{"status":"UP"}` là thành công!

---

## Bước 4: Deploy Frontend lên Vercel

1. Đăng nhập [vercel.com](https://vercel.com) bằng GitHub.
2. Bấm **Add New...** → **Project** → Import repo `pickleset`.
3. Chỉnh **2 mục quan trọng**:
   - **Root Directory:** bấm **Edit** → chọn thư mục **`frontend`** (Framework Preset tự nhận **Vite**).
   - **Environment Variables:** thêm 1 biến:
     - Name: `VITE_API_URL`
     - Value: `https://pickleset-backend.onrender.com` *(đúng link Backend ở Bước 3, không cần dấu `/` cuối)*
4. Bấm **Deploy** (chỉ mất ~30–45 giây).
5. Copy link web Vercel vừa tạo, ví dụ: `https://pickleset.vercel.app`.

---

## Bước 5: Mở khóa CORS trên Render (Bắt buộc!)

1. Quay lại [dashboard.render.com](https://dashboard.render.com) → mở service `pickleset-backend` → tab **Environment**.
2. Sửa `CORS_ORIGINS` thành đúng link Vercel của bạn:
   ```
   https://pickleset.vercel.app
   ```
   *(Nếu có thêm tên miền riêng sau này thì ngăn cách bằng dấu phẩy: `https://pickleset.vercel.app,https://pickleset.vn`)*
3. Bấm **Save Changes** (Render sẽ tự khởi động lại trong ~30 giây).
4. Mở `https://pickleset.vercel.app` trên điện thoại, đăng ký tài khoản `zzzhunter888@gmail.com` (sẽ tự có quyền Super Admin), tạo CLB và test thử!

---

## Lưu ý nhỏ khi dùng gói miễn phí Render
- Render Free tự ngủ sau **15 phút không có request**, nên lần đầu mở web sau khi ngủ sẽ mất khoảng **25–45 giây** để Java khởi động lại (sau đó bấm bình thường rất mượt).
- **Mẹo giữ sân mượt trong giờ đánh CLB:** Tạo tài khoản miễn phí trên [cron-job.org](https://cron-job.org) hoặc [UptimeRobot](https://uptimerobot.com) để ping `GET https://pickleset-backend.onrender.com/api/public/health` mỗi **10–14 phút** trong khung giờ CLB hay ra sân (ví dụ 17h–22h).
- **Mẹo dùng như App trên điện thoại:** Mở link web trên Safari (iPhone) → bấm nút **Chia sẻ** → **Thêm vào MH chính** (hoặc Chrome Android → **Cài đặt ứng dụng**). Web đã tối ưu toàn màn hình và thao tác 1 tay như app native.
