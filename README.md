# VietCareer AI

Trợ lý nghề nghiệp dành cho người dùng Việt Nam: quản lý hồ sơ có nguồn, đối chiếu mô tả công việc, chuẩn bị CV và theo dõi ứng tuyển.

## Ứng dụng

Ứng dụng chính nằm trong [`product/`](product/). Stack: Next.js/TypeScript, Better Auth, PostgreSQL và worker riêng. Đây là companion độc lập dựa trên Career-Ops; web upstream trong `web/` không thuộc triển khai VietCareer AI.

- Hồ sơ có phiên bản, tài liệu nguồn và dữ kiện chờ người dùng duyệt.
- Nhập JD thủ công, lưu nguyên văn và đối chiếu bằng chứng theo thang 1–5.
- CV có tham chiếu dữ kiện, so sánh/chỉnh bản CV, xuất PDF tiếng Việt, thư và email nháp.
- Tracker có lịch sử, xác nhận đã nộp, chuẩn bị phỏng vấn và ghi chú.
- Nhiều tài khoản, kiểm quyền sở hữu, hàng đợi bền vững, hạn mức, xuất/xóa dữ liệu và nhật ký phục hồi.
- Demo dùng tài khoản riêng và dữ liệu tổng hợp, tách khỏi luồng AI thật.
- Danh mục việc làm thật từ 8 nhà tuyển dụng qua SmartRecruiters/Greenhouse: tìm tiếng Việt có/không dấu, lọc địa điểm/doanh nghiệp/hình thức/phòng ban, đọc JD và lưu bản có nguồn. Lần kiểm ngày 06/12/2026 ghi nhận 392 tin tại Việt Nam; số lượng thay đổi theo nguồn.

## Chạy trên Windows

Yêu cầu Node.js 24+ và npm. Trong PowerShell:

```powershell
git clone https://github.com/tungnguyen2k5vp/VietCareer.git
Set-Location VietCareer/product
npm ci
$env:PLAYWRIGHT_BROWSERS_PATH = '.local/playwright'
npx playwright install chromium
npm run db:local
```

Giữ PostgreSQL chạy. Mở terminal thứ hai trong `product`:

```powershell
npm run db:migrate
npm run catalog:sync
npm run worker
```

Terminal thứ ba trong `product`:

```powershell
npm run dev
```

Mở <http://127.0.0.1:3100>. Chọn **Trải nghiệm không gian demo** hoặc tự đăng ký tài khoản. Database, tài khoản và mật khẩu trên máy phát triển không được đưa vào repository.

Mục **Khám phá việc làm** dùng dữ liệu doanh nghiệp thật, kể cả khi xem bằng tài khoản demo. Muốn lưu JD và chuẩn bị hồ sơ cá nhân, đăng ký tài khoản riêng. Danh sách nguồn được kiểm tra theo yêu cầu và có cache, không phải toàn bộ thị trường. Chọn **Kiểm tra cập nhật** trong giao diện hoặc chạy lại `npm run catalog:sync`; các lượt kiểm quá gần nhau được giới hạn 15 phút. JD được đọc khi chọn tin và giữ thời điểm đọc gốc trong cache tối đa 10 phút.

Lần chạy `db:local` đầu tiên tạo `.env.local` với secret ngẫu nhiên. AI thật cần `AI_BASE_URL`, `AI_MODEL` và `AI_API_KEY` nếu nhà cung cấp yêu cầu. Không có khóa thì không tự chuyển kết quả thật sang demo.

## Tài liệu và kiểm chứng

- [Hướng dẫn đầy đủ: Windows, container, backup/restore](product/README.md)
- [Nghiệm thu và giới hạn hiện tại](docs/ACCEPTANCE.md)
- [Kiến trúc](docs/ARCHITECTURE_VN.md) · [Hợp đồng AI](docs/AI_CONTRACTS.md) · [Nguồn việc làm](docs/SOURCES.md)
- [Khảo sát upstream](docs/REPO_AUDIT.md) · [Nguồn gốc và cập nhật](docs/UPSTREAM.md)

Trạng thái: **integration-ready**, luồng demo **demo-verified**. Build, kiểm thử nhiều tài khoản, worker, PDF, desktop/mobile và Docker đã chạy qua. Chưa kiểm chứng model AI thật; CareerViet chưa bật vì cần quyền truy cập phù hợp. CV giữ nguyên lời dữ kiện đã xác nhận; chọn tiếng Anh thay đổi nhãn và thư, không tự dịch dữ kiện.

Kiểm chứng trong `product`: `npm run typecheck`, `npm test`, `npm run build`, `npm run test:integration`, `npm run test:browser`. Danh mục thật có kiểm tra riêng qua `npm run test:catalog` và `npm run test:catalog:browser` sau khi khởi động web/worker, migration và đồng bộ nguồn. Bật `VC_PDF_TEST=1` để chạy cả kiểm PDF tiếng Việt nhiều trang.

## Nguồn gốc và giấy phép

Dựa trên [Career-Ops](https://github.com/career-ops-hq/career-ops), commit `09a9b5534e9c8a373fb450c86d3f26d1849f6ddd`. Giữ nguyên lịch sử và giấy phép [MIT](LICENSE), bản quyền Santiago Fernández de Valderrama. Xem [README upstream](README.career-ops.md) và [lưu ý nhãn hiệu](TRADEMARK.md). VietCareer AI là sản phẩm độc lập.
