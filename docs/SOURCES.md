# Nguồn công việc

## Danh mục việc làm tại Việt Nam

Danh mục dùng các API GET cho tin đã công bố của tám doanh nghiệp. SmartRecruiters giới hạn danh sách theo `country=vn` và `destination=PUBLIC`, rồi kiểm tra lại quốc gia trên từng tin. Greenhouse Axon lọc từ trường địa điểm công khai của tin. Việc làm từ xa chỉ xuất hiện trong danh mục khi nguồn ghi địa điểm tại Việt Nam. Ứng viên cần kiểm tra điều kiện làm từ xa, visa và quyền làm việc với doanh nghiệp. [SmartRecruiters Posting API](https://developers.smartrecruiters.com/docs/posting-api) · [SmartRecruiters API danh sách tin](https://developers.smartrecruiters.com/reference/v1listpostings) · [Greenhouse Job Board API](https://docs.greenhouse.io/job-board.html)

| Nguồn | Số tin tại lần đồng bộ ngày 2026-12-07 |
| --- | ---: |
| Bosch Group · SmartRecruiters | 203 |
| Grab · SmartRecruiters | 55 |
| QIMA · SmartRecruiters | 51 |
| Avery Dennison · SmartRecruiters | 35 |
| Axon · Greenhouse | 15 |
| Renesas Electronics · SmartRecruiters | 12 |
| Gameloft · SmartRecruiters | 9 |
| Endava · SmartRecruiters | 6 |
| **Tổng** | **386** |

Ngày 2026-12-07 lúc 09:28 (UTC+7), lệnh catalog:sync đọc lại danh sách qua adapter của sản phẩm; cả tám nguồn trả healthy và cập nhật tổng 386 tin. Đây là danh sách do nguồn công bố tại thời điểm kiểm tra, không bảo đảm vị trí chưa được tuyển đủ. Lần kiểm ngày 2026-12-06 đã đọc thành công mô tả một tin từ mỗi doanh nghiệp. Danh mục dùng ngày công bố của nguồn nếu có. Lương để trống khi adapter chưa có dữ liệu lương có cấu trúc. Mô tả văn bản được đọc theo yêu cầu khi chọn một tin. Liên kết ứng tuyển mở trang do doanh nghiệp công bố.

Adapter giới hạn SmartRecruiters ở ba trang, tối đa 100 tin mỗi trang. Trạng thái `partial` báo có giới hạn phạm vi hoặc lỗi ở một phần phản hồi. Mỗi lượt đọc có thời hạn tám giây và mỗi phản hồi tối đa 2 MB. Máy chủ kết nối HTTPS đến host API cố định qua IPv4 công khai đã kiểm tra và giữ tên gốc khi xác thực TLS. Đường dẫn dùng mã doanh nghiệp trong cấu hình và chỉ chấp nhận mã tin dạng số. Các con số ở trên thay đổi khi doanh nghiệp cập nhật danh sách.

## Nguồn nhập JD trước đây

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
