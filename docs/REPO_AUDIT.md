# Khảo sát Career-Ops

Khảo sát ngày 2026-12-06 tại `D:\ReactJS\VietCareer AI`, PowerShell, Git 2.53.0.windows.2, Node.js 24.11.1 và npm 11.6.2. Checkout `main` sạch khi bắt đầu, theo dõi `origin/main`; remote `https://github.com/career-ops-hq/career-ops.git`; SHA `09a9b5534e9c8a373fb450c86d3f26d1849f6ddd`. Manifest gốc v1.41.0 dùng npm và không có lockfile npm được theo dõi. Web v0.19.0 có `web/package-lock.json`. Cả hai yêu cầu Node `^22.13.0 || >=23.4.0`. Web khai báo Next.js 16.4.6, React 19, TypeScript 7.0.2 và Tailwind 4.

| Năng lực | File thực tế | Đã kiểm tra đến đâu | Cách tái sử dụng | Cần chỉnh gì | Giới hạn |
| --- | --- | --- | --- | --- | --- |
| Web và chạy nền | `web/README.md`, `docs/WEB_UI.md`, `web/server.mjs`, `web/src/proxy.ts`, `web/src/lib/origin-guard.mjs`, `web/src/app/api/run/route.ts`, `web/src/lib/spawn-cli.mjs`, `web/src/app/api/scheduled-jobs/` | Đọc tài liệu và mã | Tham khảo quy trình và cách hiển thị trạng thái | Dùng web sản phẩm, session và quyền sở hữu riêng, hàng đợi DB riêng | Bảo vệ loopback, Host/Origin và fencing của CLI là cho máy cá nhân. Route chạy agent với workspace và môi trường process. Chưa chạy web upstream |
| Hợp đồng dữ liệu | `DATA_CONTRACT.md`, `ARCHITECTURE.md`, `docs/ARCHITECTURE.md`, `path-resolver.mjs` | Đọc tài liệu và mã | Giữ CLI nguyên bản, trao đổi snapshot/artifact | DB sản phẩm là nguồn chính. Tạo workspace riêng nếu gọi script có trạng thái | Nhiều override lấy từ `process.env`; không an toàn khi đổi env theo request trong process dùng chung |
| JD và liveness | `web/src/app/api/jd/extract/route.ts`, `fetch-jd.mjs`, `check-liveness.mjs`, `liveness-core.mjs`, `liveness-api.mjs`, `liveness-browser.mjs`, `posting-guard.mjs` | Đọc mã và chạy test liveness/guard | Dùng `guard` cho phân tích văn bản đầu vào và giữ liveness tách biệt | Khi bật URL fetch, giới hạn nguồn, DNS/redirect/subresource, kích thước và timeout. Giữ dán JD | Test fixture không xác nhận nguồn thật. Guard là tín hiệu, không phải ranh giới quyền |
| Nguồn Việt Nam | `docs/SUPPORTED_JOB_BOARDS.md`, `providers/ADDING_A_PROVIDER.md`, `providers/itviec.mjs`, `providers/careerviet.mjs`, `scan-topdev.mjs` | Đọc tài liệu/mã, test fixture ITviec/CareerViet. Test TopDev cần Playwright | Cân nhắc dùng `parseListingPage` sau bước fetch giới hạn do sản phẩm kiểm soát. ITviec/CareerViet parse listing HTML, TopDev dùng Chromium | Giữ provenance, dedup theo ID/URL, báo lỗi nguồn, kiểm tra phạm vi sử dụng trước khi bật | Chưa thử live. Metadata từ card không đủ xác nhận JD, lương hay tin còn mở. Miêu tả đo live từ upstream không là kết quả phiên này |
| Hồ sơ và nhập tài liệu | `intake.mjs`, `modes/intake.md`, `career-profile.mjs`, `validate-profile.mjs` | Đọc mã nhập liệu và hợp đồng xác nhận | Áp dụng review trước khi ghi claim; tham khảo trích xuất PDF từ Poppler | Thêm nguồn, vị trí, trạng thái xác nhận và phiên bản theo owner | Intake gốc dùng file, không xử lý OCR/DOCX trong luồng PDF v1 |
| Đánh giá | `modes/oferta.md`, `modes/vi/tuyen-dung.md`, `modes/_shared.md`, `lib/score-action.mjs`, `openai-eval.mjs` | Đọc rubric và hợp đồng đầu ra; chưa gọi model | Giữ thang 1–5 và phân biệt độ chắc chắn, blocker, recommendation, legitimacy | Gắn phiên bản rubric/prompt, validate schema, quote và claim ID trên snapshot | Rubric upstream tích hợp năm chiều bằng phán đoán; A–H là cấu trúc báo cáo. Giữ điểm riêng với bằng chứng, liveness và quyết định |
| Kiểm tra CV | `verify-cv-facts.mjs`, `story-provenance-check.mjs`, `modes/pdf.md` | Đọc mã và chạy test bullet drift/delegated authorship | Dùng quy tắc quy nguồn và chống nâng quyền thực hiện | Xác minh nghĩa và claim ID đúng phiên bản; test riêng tiếng Việt | Test upstream cho thấy bullet drift có nhánh bỏ qua tài liệu phi tiếng Anh; không dùng một mình làm cổng xác nhận tiếng Việt |
| CV/PDF và bản nháp | `build-cv-html.mjs`, `generate-pdf.mjs`, `templates/ats/cv-template.ats.html`, `generate-cover-letter.mjs`, `docs/CV_VISUAL_TESTING.md` | Đọc cơ chế render/input và tài liệu visual | Tham khảo template một cột và cách chặn yêu cầu mạng khi render | Render từ template kiểm soát và escape, kiểm tra text và multi-page | Chưa chạy Chromium, chưa xuất hay kiểm ảnh PDF upstream |
| Tracker/phỏng vấn | `tracker-parse.mjs`, `set-status.mjs`, `merge-tracker.mjs`, `pipeline-lock.mjs`, `templates/states.yml`, `modes/tracker.md`, `modes/_tracker-tsv.md`, `modes/interview/` | Đọc hợp đồng và mã, chạy fixture parser điểm | Giữ khái niệm chuyển trạng thái, ghi nhận cập nhật, tách dữ liệu STAR khỏi hồ sơ | Chỉ map trạng thái khi trao đổi; kiểm phiên bản cập nhật trong DB và yêu cầu người dùng xác nhận đã gửi | Tracker gốc là Markdown + TSV, khóa cục bộ, không quản lý quyền nhiều tài khoản |

Tài liệu định hướng gồm `README.md`, `README.vi.md`, `AGENTS.md`, `CONTRIBUTING.md` và `LICENSE`. Xem [nguồn và quy trình cập nhật](UPSTREAM.md).

## Baseline

Chạy lệnh sau tại root bằng Node 24.11.1; 53 test qua, 0 lỗi.

```powershell
node --test tests/providers/careerviet.test.mjs tests/providers/itviec.test.mjs tests/liveness-core.test.mjs tests/posting-guard.test.mjs tests/verify-cv-facts-bullet-drift.test.mjs tests/verify-cv-facts-delegated-authorship.test.mjs tests/tracker-parse-score.test.mjs
```

Lần chạy có thêm `tests/scan-topdev.test.mjs` báo 53 qua, 1 lỗi tải module vì root chưa có dependency `playwright`. Đây là lỗi chuẩn bị môi trường. npm registry trả đúng phiên bản Playwright 1.65.1 và Next.js 16.4.6 khi kiểm manifest. Chưa chạy bộ test upstream đầy đủ, web build, Chromium/PDF, AI hoặc nguồn tin live.

## Kết luận

Chọn **C — companion qua adapter**. A phải chuyển web local-first từ access control loopback sang mô hình nhiều owner và thay luồng CLI/file; B phù hợp nếu phần giao diện/lõi có ranh giới ổn định, nhưng các route hiện tại gọi workspace cục bộ và các component công việc phụ thuộc mô hình đó. C giữ một web sản phẩm được triển khai và một worker, giữ web upstream như công cụ gốc, và giới hạn adapter vào các hàm/hợp đồng đã kiểm tra. PostgreSQL sở hữu dữ liệu nghiệp vụ. Với script cần workspace, dùng process riêng mỗi owner/run, snapshot bất biến và kết quả được validate trước khi ghi.
