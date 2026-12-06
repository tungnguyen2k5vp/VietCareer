# Career-Ops upstream

- Kho mã `https://github.com/career-ops-hq/career-ops.git`
- Commit đối chiếu `09a9b5534e9c8a373fb450c86d3f26d1849f6ddd`, core 1.41.0, web 0.19.0.
- Giấy phép MIT. Giữ thông báo bản quyền và toàn văn [LICENSE](../LICENSE) khi phân phối mã upstream hoặc phần đáng kể của nó. Xem [TRADEMARK.md](../TRADEMARK.md) về nhãn hiệu. VietCareer AI là sản phẩm companion độc lập.
- Nhánh làm việc cục bộ `vietcareer-ai` chứa ứng dụng và adapter trong `product/`, cấu hình container và tài liệu bàn giao; xuất bản vào nhánh `main` của `https://github.com/tungnguyen2k5vp/VietCareer`. Remote `origin` là repository sản phẩm; `upstream` là Career-Ops. Core và web upstream giữ nguyên; `web/` không nằm trong triển khai sản phẩm. README gốc được giữ tại `README.career-ops.md`. Đối chiếu patch bằng `git diff 09a9b5534e9c8a373fb450c86d3f26d1849f6ddd` và kiểm trạng thái bằng `git status --short`.

## Cập nhật

1. Fetch mã nguồn vào checkout sạch bằng `git fetch upstream`. Nếu clone repository sản phẩm lần đầu, thêm remote bằng `git remote add upstream https://github.com/career-ops-hq/career-ops.git`. Giữ commit phiên bản đang chạy để rollback. Không chạy updater CLI trên workspace runtime của sản phẩm.
2. So sánh phiên bản mới với SHA audit. Đọc thay đổi ở Data Contract, rubric, parser nguồn, guard, renderer và dependencies. Nếu cập nhật pin, ghi SHA mới và chạy adapter tests cùng các fixture hợp đồng.
3. Kiểm chứng dữ liệu tiếng Việt và cổng nhiều tài khoản theo acceptance. Live smoke dùng cấu hình được phép. Khi adapter đổi payload, cập nhật rubric/prompt/adapter version để các kết quả lịch sử giữ đúng cách sinh.
4. Chỉ đưa cập nhật qua build sản phẩm sau khi gate qua. Khi rollback, dùng build và SHA cũ, đồng thời kiểm tương thích migration PostgreSQL.

Nếu cần chạy core có side effect, dùng mã upstream chỉ đọc, argv cố định do adapter chọn, child env allowlist và thư mục riêng do worker tạo theo ownerId/runId. Kiểm containment, timeout, kích thước và schema của đầu ra. Trao đổi bằng snapshot và artifact; PostgreSQL là nguồn chính cho sản phẩm. Xem phạm vi kiểm chứng tại [REPO_AUDIT.md](REPO_AUDIT.md).
