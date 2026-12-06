# Tiến độ VietCareer AI

Mục tiêu `multiuser-beta`. Checkout nguồn Career-Ops MIT tại `09a9b5534e9c8a373fb450c86d3f26d1849f6ddd`. [Khảo sát và baseline](REPO_AUDIT.md)

| Mốc | Thực hiện | Kiểm chứng và việc còn lại |
| --- | --- | --- |
| 0 · Khảo sát | Đọc code, hợp đồng file, provider, pipeline và web upstream. Chọn lớp sản phẩm trong `product/`. | Xem audit và ADR. |
| 1 · Luồng hoàn chỉnh | Hồ sơ có phiên bản, worker trích xuất có duyệt, JD tay, đánh giá, CV/PDF và tracker, lưu bằng PostgreSQL. | Migration schema sạch và chạy lặp đã qua. Fixture PDF dài tiếng Việt qua kiểm tra text. Smoke xác nhận tải lại trang sau upload vẫn thấy tác vụ và duyệt được đề xuất. |
| 2 · Nguồn Việt Nam | Provenance cho JD tay, chuẩn hóa lương/địa điểm/URL, adapter CareerViet thử nghiệm và nhập JD từ URL Greenhouse có phạm vi cố định. | Greenhouse đọc live qua GET chính thức. Fixture CareerViet phân biệt 403, 429, partial và thay đổi parser; vẫn cần xác minh quyền nguồn và kiểm chứng live. |
| 3 · Nhiều tài khoản | Better Auth; owner-scoped; worker lease, quota, idempotency; xuất và xóa theo owner. | Tích hợp qua với ba tài khoản, phục hồi lease và race xóa dữ liệu đang xử lý. |
| 4 · Hoàn thiện beta | Dashboard, hồ sơ, vận hành tác vụ, CV/thư, tracker, phỏng vấn và cài đặt dữ liệu. | Smoke Playwright desktop/mobile đã qua, gồm PDF demo, hồ sơ và JD tay, tracker, cô lập, xuất và xóa tài khoản. |
| 5 · Bàn giao | Env, lockfile, migration, lệnh Windows, Compose và quy trình backup/restore. | Compose production build và browser smoke qua với volume mới, migrations 001–005. Dump/restore trên PostgreSQL 18.4 độc lập giữ tài khoản đối chứng và loại tài khoản đã xóa cùng bytes nguồn. |
| 6 · Khám phá việc làm thật | Danh mục tin tuyển dụng công khai tại Việt Nam, bộ lọc và trạng thái nguồn, xem JD gốc và lưu theo tài khoản. Tổng quan ưu tiên tìm việc và vẫn hỗ trợ dán JD. | Đã đọc 392 tin từ tám doanh nghiệp trong lượt đồng bộ kiểm chứng. Browser smoke qua desktop, tablet và mobile. Tính năng tạo tài liệu trong tài khoản cá nhân vẫn cần endpoint AI được cấu hình. |

Môi trường đã dùng: Node.js 24, npm, Windows x64, PostgreSQL nhúng 18.3, Chromium 159. Dữ liệu thử nghiệm tổng hợp. [Lệnh chạy](../product/README.md) · [Kết quả kiểm chứng](ACCEPTANCE.md)
