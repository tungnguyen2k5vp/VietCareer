# Hợp đồng AI

Worker dùng phiên bản hồ sơ và bản chụp tin tuyển dụng gắn với tác vụ. Prompt `vc-2.0` gửi JD đã chuẩn hóa, metadata công việc có nguồn, nguyện vọng có cấu trúc và các dữ kiện đã xác nhận. JD và dữ kiện là dữ liệu JSON. Provider không có công cụ hoặc quyền thực hiện hành động bên ngoài.

## JD và đánh giá

JD chuẩn hóa `posting-guard-text-1` dùng posting guard, xuống dòng LF và Unicode NFC. Bản chụp giữ JD thô và nguồn tuyển dụng. Prompt và kiểm chứng trích dẫn dùng cùng bản chuẩn hóa. Báo cáo lưu phiên bản và SHA-256 của văn bản chuẩn hóa. Trích dẫn thuộc bản chuẩn hóa và chưa có vị trí tương ứng trong JD thô.

`evaluate_fit` schema 2 nhận từ model danh sách trích dẫn nguyên văn, phân loại yêu cầu và ID dữ kiện liên quan. Server kiểm từng trích dẫn và chỉ chấp nhận ID đã xác nhận trong hồ sơ của tác vụ. Server hiển thị dữ kiện nguyên văn cùng trích dẫn và tự tạo nhận xét bằng mẫu. Liên kết model đề xuất cần người dùng đối chiếu. Trùng nguyên văn được đánh dấu là đối chiếu trực tiếp. Chưa có liên kết được ghi là chưa rõ.

Điểm từ 1–5 diễn tả mức bao phủ của bằng chứng trong các yêu cầu được trích xuất. Mức 5 nghĩa là toàn bộ trích dẫn có đối chiếu nguyên văn. Mức 4 nghĩa là ít nhất một nửa có đối chiếu nguyên văn. Mức 3 nghĩa là có đối chiếu nguyên văn dưới một nửa. Mức 2 gồm liên kết cần xem xét. Mức 1 nghĩa là chưa tìm thấy liên kết trong tập đã xem xét. Thiếu hồ sơ xác nhận hoặc yêu cầu thì điểm để trống. Kết quả giữ nguyên theo phiên bản hồ sơ đã dùng. Điểm không dùng để dự báo xác suất được tuyển.

Nguyện vọng gồm chức danh đích, địa điểm, hình thức làm việc, khả năng chuyển nơi ở và mức lương tối thiểu. Các trường hồ sơ tự do cũ và nơi ở cá nhân được giữ cho mục đích hiển thị. Mỗi so sánh có nguồn hồ sơ và nguồn job. Chỉ điều kiện được chọn bắt buộc và có kết quả `violated` tạo blocker. `unknown` cần xác minh thêm. Chức danh so khớp theo tên đã chọn. Địa điểm nhiều cơ sở hoặc vùng chưa định danh giữ trạng thái chưa rõ khi không khớp. Lương chỉ so sánh cùng tiền tệ, kỳ trả và gross/net đã biết. Một khoảng lương giao với mức tối thiểu chưa xác nhận được kết quả.

Artifacts cũ thiếu schema 2 vẫn đọc được và có nhãn phiên bản trước khi nâng cấp. Chạy lại đánh giá để nhận kết quả theo kiểm chứng mới.

## CV và phỏng vấn

Model chọn ID đã xác nhận. CV giữ nguyên nội dung dữ kiện và renderer kiểm lại trước khi xuất. CV nhóm dữ kiện thành kinh nghiệm, dự án, học vấn, kỹ năng, chứng chỉ và thông tin khác. Thứ tự các nhóm theo lần xuất hiện đầu tiên trong danh sách đã chọn. Các mục trong nhóm theo thứ tự người dùng sắp xếp. Ngôn ngữ Việt/Anh đổi nhãn mẫu. Muốn có nội dung đã dịch, người dùng cần bổ sung dữ kiện bằng ngôn ngữ tương ứng và xác nhận. Thư và email dùng mẫu trung tính và lưu ở dạng bản nháp.

Bản luyện phỏng vấn dùng câu hỏi mẫu, gợi ý STAR và dữ kiện nguyên văn do model chọn. Ghi chú luyện tập tách khỏi hồ sơ.

## Adapter và hạn mức

Cấu hình `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` nếu endpoint yêu cầu và `AI_OUTPUT_TOKEN_PARAM` theo capability của endpoint. Giá trị hợp lệ gồm `max_tokens` và `max_completion_tokens`. Adapter gửi trường đã khai báo với giới hạn 4.096 token. Kiểm tra sẵn sàng dùng `GET /models` và khớp ID, không gọi completion. Ollama cục bộ dùng loopback hoặc hostname container `ollama`. Redirect bị từ chối.

Yêu cầu JSON giới hạn 120.000 byte trước khi giữ chỗ provider. Phản hồi giới hạn 512.000 byte và phải đúng schema. Adapter báo token đầu vào và đầu ra nếu có, để `null` khi chưa biết. Timeout và 429 có mã lỗi cho worker. Lỗi live hiển thị lỗi và giữ nguyên chế độ live.

Kiểm chứng bằng provider HTTP giả lập trên loopback và bộ kiểm Chromium cho PDF tiếng Việt nhiều trang. Model thật còn chờ kiểm chứng. PDF đầu vào có giới hạn 5 MB, 40 trang và 120.000 ký tự. PDF.js có 12 giây để đọc, còn tiến trình parser cách ly có tổng cộng 15 giây và trần heap 192 MiB. Lớp văn bản đã đọc được lưu đầy đủ trong giới hạn này. Giao diện trả tối đa 100 đề xuất mỗi trang để người dùng xem và xác nhận.
