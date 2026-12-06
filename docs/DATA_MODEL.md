# Mô hình dữ liệu

DDL được quản lý trong [`product/migrations`](../product/migrations/). `product_migration` lưu migration đã áp dụng. Các mốc thời gian nghiệp vụ dùng `timestamptz` và API tuần tự hóa ISO 8601.

| Bảng | Vai trò và ràng buộc |
| --- | --- |
| `user`, `session`, `account`, `verification` | Better Auth quản lý identity và mật khẩu đã hash. Xóa account thu hồi session qua FK. |
| `workspace_settings` | Một dòng theo owner, chứa chế độ demo/live, bộ đếm profile và thông tin tình trạng nguồn. |
| `source_document` | Owner/id, metadata và bytes gốc. Worker ghi text trích xuất và đề xuất có liên kết nguồn để người dùng đọc và xác nhận. Giới hạn nhập áp dụng tại server. |
| `profile_version` | PK owner/version và ID UUID. JSON lưu hồ sơ, claim, provenance và trạng thái xác nhận của người dùng. |
| `saved_job` | Job riêng của owner với snapshot JSON, URL chuẩn, hash, trạng thái, ghi chú và version cập nhật. URL đã chuẩn hóa có unique index theo owner khi tồn tại. |
| `application_event` | Nối owner/job, trạng thái trước/sau, ghi chú, thời điểm gửi và artifact được ghi nhận nếu có. |
| `task_run` | Snapshot hồ sơ/JD hoặc nguồn trích xuất, hash, lease, deadline, trạng thái, attempt và result ID. Unique owner/idempotency key. FK chứa owner với job/profile version hoặc tài liệu. |
| `artifact` | JSON đánh giá/CV/phỏng vấn, PDF cho CV, profile version và cờ xác nhận xuất. Một artifact mỗi owner/task. |
| `daily_usage`, `usage_ledger` | Quota theo owner/ngày UTC; mỗi run/attempt ghi provider/model, token nếu có, độ trễ và kết quả. |
| `audit_event`, `account_deletion`, `document_deletion` | Audit nghiệp vụ. Tombstone kế thừa ID và thời điểm, journal tài liệu giữ lựa chọn có xóa claim. Tombstone tài khoản nằm ngoài cascade. |
| `catalog_job`, `catalog_source_run` | Cache tin công khai theo nguồn và requisition ID, văn bản tìm kiếm chuẩn hóa, trạng thái lần đồng bộ và thời điểm đọc. Không chứa dữ liệu ứng viên. |
| `catalog_job.detail`, `catalog_detail_limit` | Cột JSON giữ JD được xác minh, reservation và timestamp trên cache tin; bảng giới hạn tải mới theo tài khoản/phút. Timestamp nguồn được giữ nguyên khi đọc cache. |

Xóa nguồn loại bỏ các phiên bản còn giữ tham chiếu nguồn và kết quả phụ thuộc. Người dùng có thể giữ phần claim đã xác nhận trong phiên bản mới với tham chiếu nguồn bị gỡ, hoặc xóa claim cùng tài liệu. Xóa tài khoản xóa dữ liệu theo owner và để lại tombstone tối thiểu phục vụ chính sách phục hồi. Bản sao do nhà cung cấp AI quản lý có quy trình riêng. [Khôi phục](../product/README.md#sao-lưu-và-khôi-phục)
