# Nguồn công việc

| Nguồn | Khả năng hiện tại | Phạm vi | Tình trạng |
| --- | --- | --- | --- |
| Nhập tay | manual_only | JD do người dùng dán, URL tham chiếu tùy chọn | Hoạt động độc lập với các nguồn ngoài; liveness vẫn unknown |
| CareerViet | disabled theo mặc định; experimental khi đã có quyền và bật `CAREERVIET_ENABLED=1` | Một trang danh sách, metadata card, dùng lại parser upstream | Kiểm fixture upstream và kiểm phân loại lỗi sản phẩm. Chưa quét listing live |
| Greenhouse · Stripe | experimental | Một tin theo ID qua API công khai, lấy JD và metadata | Smoke live ID 7292520 qua adapter thành công |
| ITviec | disabled | Đã đọc parser upstream | Test parser fixture upstream qua |
| TopDev | disabled | Đã đọc scanner Chromium upstream | Test scanner upstream thiếu package Playwright tại root |

Điều khoản CareerViet hạn chế việc thu thập bằng công cụ và việc sử dụng thương mại. Kiểm tra điều khoản ngày 2026-12-06. Chưa có căn cứ cho phép sản phẩm truy xuất tự động, nên chưa kích hoạt và chưa chạy smoke listing CareerViet. [Điều khoản CareerViet](https://careerviet.vn/vi/jobseekers/use)

Adapter CareerViet xây yêu cầu HTTPS host/path cố định, kiểm IPv4 phân giải, dùng IP đã kiểm khi mở kết nối TLS và giữ SNI/Host gốc. Không đi theo redirect, tải tài nguyên phụ, dùng cookie hoặc chạy JavaScript. Chỉ một trang trong mỗi lần kiểm có cấp quyền, body 2 MB, tối đa 8 giây cho yêu cầu. HTTP 403/429, markup thiếu và các lỗi mạng được phân loại riêng khỏi danh sách thành công. Một card không xác nhận tin còn mở.

Lương giữ văn bản gốc, tiền tệ, chu kỳ và gross/net/unknown; thiếu đơn vị hoặc có nhiều tiền tệ thì để số tiền rỗng. Không quy đổi ngoại tệ. URL loại bỏ khóa theo dõi thông dụng và giữ requisition query. Địa điểm giữ nội dung gốc; alias chuẩn hóa không suy ra nơi ứng viên được phép làm việc.

## Smoke API Greenhouse

Tài liệu Greenhouse công bố luồng GET của Job Board API cho các tin đã xuất bản. Website tuyển dụng Stripe công khai cùng mã 7292520. Adapter chỉ cho phép mã số, host HTTPS cố định và đường dẫn Stripe cố định. URL người dùng dán là tham chiếu và không được dùng làm đích truy xuất. Luồng này không gọi API gửi hồ sơ. [Tài liệu Greenhouse](https://docs.greenhouse.io/job-board.html) · [Trang tuyển dụng Stripe](https://stripe.com/careers/apply/backend-engineer-developer-end-user-experience-platform/7292520)

Ngày 2026-12-06 lúc 10:15 UTC, gọi `probeGreenhouseStripe("7292520")` trong thư mục `product` bằng `node --import tsx --input-type=module`. Kết quả healthy, ID 7292520, JD 3.366 ký tự. API trả Toronto, San Francisco, làm từ xa ở Hoa Kỳ/Canada. Đây là tin kiểm chứng API, chưa có bằng chứng nhận ứng viên ở Việt Nam. Một ID Singapore cũ trả 404 tại API. Không chạy định kỳ và không lưu JD smoke trong repository.

Workspace thật dùng `probe_source` với `sourceId` là `greenhouse-stripe` và `jobId` gồm 5–12 chữ số. CareerViet dùng `sourceId` là `careerviet` khi được bật. Chế độ demo dùng dữ liệu tổng hợp riêng. Bản JD chỉ mang provenance truy xuất khi URL và nội dung khớp dữ liệu nguồn đã đọc. JD được sửa hoặc dán riêng tiếp tục lưu như nội dung thủ công.
