# Nghiệm thu VietCareer AI

Trạng thái `integration-ready`, với luồng tổng hợp `demo-verified`. Cổng `beta-verified` còn cần xác minh AI thật bằng endpoint/model được phép.

| Cổng | Bằng chứng | Kết quả |
| --- | --- | --- |
| Migration sạch, chạy lại | `npm run db:local`, `npm run db:migrate` hai lần | Windows PostgreSQL 18.3 khởi tạo, áp dụng schema, lần hai thoát 0. Migrations 001–005 cũng chạy từ đầu trên DB staging riêng. |
| Kiểu dữ liệu | `npm run typecheck` | Thoát 0 trong checkout Windows. |
| Unicode, tệp lỗi, chứng cứ, lương, URL, trạng thái nguồn, AI contract | `$env:VC_PDF_TEST='1'; npm test` | 7 test qua. Bao gồm PDF nhiều trang tiếng Việt, giới hạn process con và adapter qua máy chủ HTTP cục bộ giả lập. |
| Dependency advisories | `npm audit` | 0 ở lockfile hiện tại. |
| Compose | Build image, chạy Compose trên project/volume/loopback riêng, chạy `npm run test:browser` với origin tương ứng | PostgreSQL 18.4 healthy, DB không có cổng host, migrations 001–005 exit 0. Toàn bộ browser smoke qua trên production web và worker Linux, gồm parser upload Markdown, tạo và tải PDF. Đã dọn tài nguyên project smoke. |
| Sao lưu và xóa tài khoản khỏi bản phục hồi | `pg_dump`/`pg_restore` trên container PostgreSQL 18.4 cách ly, sau đó replay `account_deletion` | Tài khoản giả lập đã xóa và bytes tài liệu của nó không xuất hiện sau replay; tài khoản đối chứng còn. |
| Replay journal sau xóa tài liệu | `node --import tsx tests/restore.ts` với `DATABASE_URL` trỏ DB staging riêng | Replay hai lần với nguồn, claim, profile, task, PDF; kiểm tra giữ hoặc xóa claim theo lựa chọn, và loại tài khoản đã xóa. |
| Build Windows | `npm run build` | Next.js biên dịch và sinh trang thành công. |
| Luồng desktop/mobile | `npm run test:browser` | Chromium 1440×1000 và 390×844. Demo, báo cáo, CV/diff/PDF, chỉnh CV thành phiên bản mới, ghi chú phỏng vấn và tracker sau refresh, hồ sơ/JD tay, upload Markdown và duyệt đề xuất sau refresh, cô lập hai người dùng, xuất và xóa dữ liệu. Kiểm tra skip link, focus drawer di động, Escape, thay đổi chưa lưu, overflow và lỗi console. |
| Tích hợp API và worker | `$env:VIETCARE_TEST_LIVE_SOURCE='1'; npm run test:integration` | Qua với ba tài khoản HTTP: CSRF, owner, lưu theo version, tác vụ chạy đồng thời, lease/retry, quota, idempotency, xuất/hủy/xóa khi task đang chạy. Parser process con đọc PDF có text tiếng Việt, tạo đề xuất và báo lỗi PDF hỏng. |
| Tích hợp live OpenAI-compatible | Cần endpoint/model và thông tin xác thực được phép | Chưa xác minh dịch vụ trực tiếp. |
| Nguồn việc làm trực tiếp | Tích hợp GET chính thức của Greenhouse cho Stripe, ID `7292520` | Đọc thành công trong smoke live. Kiểm provenance từ JD đúng, JD đã sửa giữ trạng thái thủ công. CareerViet chưa xác minh nguồn live. |

Backup thử nghiệm chạy dump/restore cho xóa tài khoản. Kiểm tra riêng dùng fixture trạng thái trước khi xóa để kiểm chứng journal nguồn và dữ liệu dẫn xuất. [Quy trình khôi phục](../product/README.md#sao-lưu-và-khôi-phục)
