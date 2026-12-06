# Kiến trúc VietCareer AI

## ADR 001 · Workspace nhiều tài khoản trên PostgreSQL

| Phương án | Ảnh hưởng |
| --- | --- |
| Mở rộng `web/` | Tận dụng UI upstream nhưng phải tách các route thao tác file/tracker của CLI khỏi ranh giới multiuser. |
| Lớp sản phẩm dùng chung UI/domain | Tái sử dụng component khi hợp đồng ổn định. Các component upstream hiện gắn với route và file workspace cục bộ. |
| Companion qua adapter trong cùng checkout | Một Next.js workspace triển khai độc lập, dùng PostgreSQL và gọi thư viện upstream qua adapter. Mã core giữ nguyên đường dẫn và được theo dõi theo commit nguồn. |

Chọn companion qua adapter trong `product/`. Kiến trúc triển khai một web và một worker, cùng dùng PostgreSQL. Lệnh CLI Career-Ops giữ hợp đồng file hiện có. Chi tiết tái sử dụng và quy trình cập nhật ở [REPO_AUDIT](REPO_AUDIT.md) và [UPSTREAM](UPSTREAM.md).

## Luồng dữ liệu

1. Next.js nhận dữ liệu đã xác thực và dùng owner từ session Better Auth. PostgreSQL là nguồn chuẩn của hồ sơ, mô tả công việc, kết quả và lịch sử ứng tuyển.
2. Khi tạo tác vụ, web lưu owner, idempotency key và tham chiếu input. Đánh giá/CV/phỏng vấn lưu snapshot hồ sơ/JD. Upload giữ bytes và tạo tác vụ trích xuất. Worker chạy parser trong process con với giới hạn bộ nhớ/thời gian và môi trường tối thiểu, sau đó kiểm tra output trước khi lưu đề xuất để duyệt. Worker giữ lease trong PostgreSQL, kiểm tra giới hạn theo owner và chỉ gọi nghiệp vụ đã biết. Hết lease có thể chạy lại trong giới hạn attempts và deadline.
3. Với tác vụ CV, worker render HTML đã escape thành PDF với Chromium và phông Be Vietnam Pro. PostgreSQL giữ bytes upload/PDF (`bytea`) trong cùng transaction với metadata. Thiết kế này đáp ứng trần tệp beta và cho phép xóa theo cascade. Khi dung lượng lớn làm chậm backup/vacuum, chuyển bytes sang object storage riêng và thêm quy trình commit/xóa artifact.
4. Worker ghi artifact và cập nhật trạng thái thành công trong cùng transaction, chỉ với lease còn hợp lệ. Owner lock và FK xử lý race với thao tác xóa. Server phục vụ tải PDF sau khi người dùng xác nhận xuất.
5. Adapter dùng lại logic chuẩn hóa URL, parser CareerViet và tín hiệu từ `posting-guard.mjs`. Dữ liệu đọc từ web/CV được xử lý như input, không có quyền tool. Worker AI dùng một endpoint do quản trị viên cấu hình. [Hợp đồng AI](AI_CONTRACTS.md) · [Nguồn việc làm](SOURCES.md)

## Vận hành

Danh mục công khai dùng `catalog_job` và `catalog_source_run` trong cùng PostgreSQL, không chứa dữ liệu ứng viên. API chỉ đọc các employer/host cố định của SmartRecruiters và Greenhouse, xác minh DNS/IP công khai và từ chối redirect. Đồng bộ có giới hạn 15 phút theo nguồn, tối đa bốn nguồn đồng thời; dữ liệu từ lần thành công trước được giữ khi nguồn lỗi hoặc đọc một phần. JD chi tiết có cache tối đa 10 phút, giữ `fetchedAt` gốc, reservation chống tải trùng và hạn mức yêu cầu nguồn theo tài khoản. Lưu việc làm lấy dữ liệu xác minh ở server, không nhận provenance từ client. `saved_job` chứa snapshot riêng không bị thay đổi khi danh mục công khai cập nhật.

PostgreSQL dùng `timestamptz` cho các mốc dữ liệu nghiệp vụ. UI hiển thị theo `Asia/Ho_Chi_Minh`. Compose dùng mạng DB riêng và bind web loopback. Quy trình TLS, secret, dump/restore và replay tombstone nằm trong [hướng dẫn chạy](../product/README.md).
