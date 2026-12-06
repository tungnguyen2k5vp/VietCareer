# VietCareer AI

Workspace tiếng Việt để quản lý hồ sơ có nguồn, lưu mô tả công việc, đánh giá độ phù hợp, chuẩn bị CV/thư và theo dõi ứng tuyển. [Phạm vi](../docs/PRODUCT_SCOPE.md) · [Nghiệm thu](../docs/ACCEPTANCE.md)

## Windows với PowerShell

Yêu cầu Node.js 24+, npm và Windows x64 cho PostgreSQL nhúng. Chạy các lệnh trong thư mục `product` từ checkout.

```powershell
npm ci
$env:PLAYWRIGHT_BROWSERS_PATH = '.local/playwright'
npx playwright install chromium
npm run db:local
```

Giữ cửa sổ PostgreSQL mở. Lần đầu chạy tạo `.env.local` với mật khẩu ngẫu nhiên và cluster `.local/postgres`. Project dùng cổng `55432`. Dừng bằng `Ctrl+C` trước khi bảo trì. Giữ bản sao `.env.local` ở nơi quản lý secret riêng.

Trong cửa sổ PowerShell thứ hai, từ `product`:

```powershell
npm run db:migrate
npm run worker
```

Trong cửa sổ thứ ba, từ `product`:

```powershell
npm run dev
```

Mở <http://127.0.0.1:3100> và tự tạo tài khoản thử nghiệm. Chọn **Trải nghiệm không gian demo** ở màn hình đăng nhập để tạo tài khoản demo riêng với hồ sơ/JD tổng hợp. Để dùng chế độ trực tiếp, đặt `AI_BASE_URL`, `AI_MODEL` và `AI_API_KEY` nếu nhà cung cấp yêu cầu, rồi khởi động lại web và worker. Đặt key trong `.env.local` hoặc môi trường bí mật của máy chủ. [Hợp đồng AI](../docs/AI_CONTRACTS.md)

`npm config get cache` cho biết npm ghi cache ở đâu. `PLAYWRIGHT_BROWSERS_PATH` đặt trình duyệt thử nghiệm trong project. Dung lượng cache mô hình và Docker volumes phụ thuộc cấu hình của runtime tương ứng.

## Linux và container

Từ thư mục gốc của checkout, điền `POSTGRES_PASSWORD` và `BETTER_AUTH_SECRET` bằng hai giá trị hex ngẫu nhiên riêng trong `product/.env.local`. Với checkout mới có thể sao chép `product/.env.example` trước khi điền. Trên Linux, `openssl rand -hex 32` tạo một giá trị. Trên PowerShell với Node.js, `node -p "require('node:crypto').randomBytes(32).toString('hex')"` tạo một giá trị. Cổng web được bind vào loopback. Dừng web native trước khi chạy Compose trên cùng cổng.

```sh
docker compose --env-file product/.env.local -f compose.yaml config --quiet
docker compose --env-file product/.env.local -f compose.yaml up --build -d
docker compose --env-file product/.env.local -f compose.yaml ps
```

Compose chạy migration trước khi bật web/worker, dùng volume `postgres` chứa DB và tệp theo transaction, và giữ PostgreSQL trên mạng nội bộ. Lệnh dừng và giữ volume:

```sh
docker compose --env-file product/.env.local -f compose.yaml down
```

Live có thể truyền dữ liệu sang dịch vụ AI đã cấu hình. Khi tự triển khai ra ngoài máy, cấu hình reverse proxy TLS, origin công khai duy nhất, quản lý secret, bản sao mã hóa và chính sách egress để giới hạn kết nối nội bộ trước khi cấp quyền truy cập.

## Đồng bộ việc làm

Sau khi chạy migration, từ thư mục `product`, chạy một lần:

```sh
npm run catalog:sync
```

Với Compose, chạy từ thư mục gốc sau khi web khởi động:

```sh
docker compose --env-file product/.env.local -f compose.yaml exec web npm run catalog:sync
```

Mục **Khám phá việc làm** cũng có nút **Kiểm tra cập nhật**. Mỗi nguồn có thời gian chờ 15 phút giữa hai lần đồng bộ. Danh mục giới hạn ở các nguồn tuyển dụng công khai đã tích hợp và giữ các tin đã tải khi nguồn tạm thời lỗi. Tài khoản demo có thể xem danh mục. Dùng tài khoản thường để lưu việc làm vào hồ sơ ứng tuyển. [Nguồn và phạm vi dữ liệu](../docs/SOURCES.md)

## Kiểm chứng

Trong `product`, chạy `npm run typecheck`, `npm test`, và `npm run build`. Sau khi cài Chromium, đặt `$env:VC_PDF_TEST = '1'` trên PowerShell trước `npm test` để chạy cả test PDF dài. Với PostgreSQL đã chạy và migration xong, chạy `npm run test:integration`. Chạy `npm run test:browser` khi web và worker đã khởi động, trên DB thử nghiệm. [Trạng thái và lệnh đã chạy](../docs/ACCEPTANCE.md)

Sau khi đồng bộ danh mục trên DB thử nghiệm, chạy `npm run test:catalog` và `npm run test:catalog:browser` với web đang chạy.

## Sao lưu và khôi phục

Giữ bản dump mã hóa ngoài checkout, giới hạn quyền đọc và định kỳ kiểm tra khôi phục. Trên Compose, dùng `pg_dump` và `pg_restore` trong container `db` với `-Fc`. Để di chuyển dump trên PowerShell, dùng `docker compose cp` giúp giữ nguyên byte. DB chứa cả tệp nguồn và PDF, vì vậy bản dump cũng chứa PII.

1. Lưu bản dump vào vùng bảo mật bằng `pg_dump -U vietcareer -Fc -f /tmp/vietcareer.dump vietcareer` trong container. Từ `product`, chạy `npm run db:deletions -- export /secure/new-deletions.json` với DB gốc. CLI yêu cầu đường dẫn mới. Lưu journal riêng khỏi bản dump, cập nhật sau các yêu cầu xóa và xuất lần cuối lúc dừng ghi. Nếu thiếu lịch sử xóa sau snapshot, giữ bản phục hồi cách ly đến khi đối chiếu đủ.
2. Dừng web và worker. Tạo DB staging mới và chạy `pg_restore --exit-on-error --no-owner -U vietcareer -d vietcareer_restore /tmp/vietcareer.dump`. Giữ DB staging cách ly khỏi người dùng và AI khi xác minh.
3. Chọn `DATABASE_URL` của **DB staging** trong môi trường shell hoặc container CLI. Từ thư mục `product`, chạy `npm run db:migrate` để áp dụng schema hiện tại, rồi chạy `npm run db:deletions -- replay /secure/new-deletions.json`. Journal áp dụng lại xóa tài khoản, tài liệu nguồn và dữ liệu dẫn xuất. Với yêu cầu xóa nguồn cũ trước migration `004`, chính sách replay bảo thủ cũng xóa claim liên quan.
4. Xóa session đã restore, chuyển các tác vụ thời điểm backup sang `cancelled` nếu chúng còn `queued` hoặc `running`, và quay vòng secret nếu cần. Xác minh tài khoản và nguồn đã xóa không xuất hiện, kiểm tra tải một PDF thử và chỉ đổi cấu hình DB sau khi đạt các bước xác minh. Dọn dump tạm khỏi container qua quyền quản trị.
