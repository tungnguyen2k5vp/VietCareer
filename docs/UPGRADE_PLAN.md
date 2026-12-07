# Nâng cấp độ tin cậy VietCareer

Mốc đối chiếu: bdb330c80f7d8d2f90f5cb6e25846623ad084b95. Cây làm việc sạch trước đợt này. Nhánh: reliability-upgrade. Phạm vi product/, workflow và Compose; giữ nguyên web/CLI upstream. Không gọi model trả phí, gửi email hoặc ứng tuyển thật.

Trạng thái dùng trong checklist: confirmed, already-fixed, not-applicable, needs-runtime-verification, implemented, blocked. Các phát hiện dưới đây được đối chiếu với code trước khi sửa. “Implemented” đi cùng bằng chứng cụ thể; không có nghĩa đã xác minh model thật.

| Mục | Đối chiếu ban đầu → hiện tại | Sửa và kiểm chứng |
| --- | --- | --- |
| A · CI product | confirmed → implemented | product-ci.yml: Node 24/lockfile/types/unit/build/PG/migration/worker/restore/browser/PDF; shared paths; live opt-in mặc định tắt. actionlint qua, SHA action được kiểm tag thật. GitHub product CI đã qua: run 47662344735 ở commit 0f97e255. |
| B1 · Canonical JD | confirmed → implemented | jd-normalization.ts/domain/enqueue: raw riêng, version/hash, prompt/quote cùng canonical snapshot. Unit U+200B, quote giả, idempotency; UI ghi rõ nguồn canonical. |
| B2 · Preferences | confirmed → implemented | inputs/preferences/profile-editor: hard/soft/unknown, role/location/workMode/relocation/salary cùng tiền tệ/kỳ/gross-net. Unit và browser remote-only/onsite, stale report. |
| B3 · Nhận xét ứng viên | confirmed → implemented | Schema 2 chỉ nhận lựa chọn nguồn, server dựng nhận xét có kiểm soát và fact nguyên văn. Unit chặn claim ngoài snapshot, quote/nhận xét giả. Legacy có nhãn riêng. |
| B4 · Dirty draft | confirmed → implemented | profile-draft.ts tách base/draft/incoming/save-ack. Unit và browser hai tab, focus refresh, save trễ/gõ tiếp, 409, mạng lỗi/retry và import giữ draft. |
| C1 · Quota PDF tay | confirmed → implemented | Server nhận diện edit, không reserve provider. Worker fixture hết quota owner/global vẫn render; giữ CV cũ. |
| C2 · Retry tài liệu | confirmed → implemented | Owner/state/error/attempt kiểm server, dùng lại bytes. Worker/API kiểm cancelled, tệp hỏng và owner khác. |
| C3 · 120 đoạn | confirmed → implemented | Giữ raw, tổng/offset/giới hạn, chọn từng đoạn theo trang, profile tối đa 100. Browser chọn đoạn 120, còn unconfirmed và giữ bản nháp. |
| C4 · Doctor | confirmed → implemented | Runtime/DB/schema/browser/heartbeat/AI/data/limits. Qua Windows và Linux container; không gọi completion. Sửa native env nạp trước registry Chromium, kiểm lại exit 0. |
| D1 · Job deletion journal | confirmed → implemented | Tombstone owner/job cùng transaction, journal v1/v2, replay idempotent. pg_dump/pg_restore thật + replay hai lần cho account/document/job/artifact và đối chứng. |
| D2 · Tương thích cũ | needs-runtime-verification → implemented | Migration mới 008–011; fixture sạch và dữ liệu 001–007 lên 011, chạy lại; native cold-backup rồi migrate và so số hàng giữ nguyên. |
| E1 · Renderer | needs-runtime-verification → implemented | Chromium pipe, PID riêng, abort dừng cây task. Fault test Windows/Linux: PDF treo bị dọn, browser khác còn sống, PDF sau qua; DB fencing chặn ghi muộn. |
| E2 · Queue/lease | confirmed → implemented | TTL chờ riêng timeout từ claim, capacity/owner fairness/global slots/retry hữu hạn. Hai replica, backlog, restart/reclaim, lease loss/expiry và late result qua fixture. |
| E3 · Read model | confirmed → implemented | Task poll nhỏ có backoff/visibility; jobs/profiles/artifacts/events trang 20 và detail theo nhu cầu, thứ tự ổn định/owner. Cap số hàng/byte và export preflight 32 MiB; không tự xóa lịch sử. Pagination/benchmark qua. |
| E4 · Quan sát | confirmed → implemented | Live/ready riêng, heartbeat/queue age/retry/error/duration/taskId/requestId. Log không chứa CV/JD/secret. Doctor/health qua. |
| F1 · Provider tổng | confirmed → implemented | Reservation PG nguyên tử request/token/concurrency + owner, output capability bắt buộc; giá phải có nguồn khi bật cost cap; usage thiếu là null, giữ reservation. Fixture nhiều owner/worker, input/body/schema/429/timeout. |
| F2 · Beta/demo/recovery | confirmed → implemented | Signup closed mặc định/invite/open server; marker demo+TTL+daily cap theo account không reset bằng xóa job; cleanup lặp; giữ demo legacy thiếu provenance. Better Auth recovery one-time/15 phút/rate-limit qua outbox. Mail thật chưa có transport. |
| F3 · Ownership | needs-runtime-verification → implemented | A/B trên profile/job/document/task/retry/artifact/download/export/delete. Giữ fixed-host/public-IP/pinning/redirect/body guard. |
| G1/G2 · CV | confirmed → implemented | Preview/PDF cùng nhóm claim.kind, chọn và đổi thứ tự trong nhóm, nguyên văn fact đã duyệt. Ngôn ngữ đổi mẫu, không hứa đã dịch. PDF tiếng Việt nhiều trang/URL dài/glyph/text extraction qua. |
| G3 · Catalog | already-fixed → already-fixed | Giữ last success/partial/error/stale. API/browser desktop/tablet/mobile qua cache fixture, không gọi nguồn ngoài. 392 tin native là snapshot đã tải từ lần trước. |

## Baseline và kiểm chứng cuối · 06/12/2026

Baseline sạch tại detached worktree product/.local/baseline-head ở bdb330c8: typecheck, 9/9 unit (0 skip gồm PDF) và production build qua. Lượt đầu trên cây đang thay đổi song song có 9 pass/2 fail do contract đang sửa không được tính baseline. Build baseline ban đầu dùng junction node_modules bị Turbopack từ chối root; cài lockfile riêng rồi build qua.

Các lệnh thật đã chạy trên bản nâng cấp:
- npm run typecheck; npm run build: exit 0.
- PLAYWRIGHT_BROWSERS_PATH=.local/playwright, VC_PDF_TEST=1, npm test: 16 pass, 0 fail, 0 skip, gồm renderer treo và PDF dài tiếng Việt.
- test:migration, test:worker, test:restore:pg, node --import tsx tests/restore.ts: qua DB riêng.
- test:auth, test:integration, test:pagination, test:browser, test:reliability:browser, test:catalog, test:catalog:browser, test:read-model: qua fixture loopback.
- test:live: chỉ chạy với HTTP provider fixture, đúng một completion tổng hợp. Model thật: pending-live-verification.
- Doctor Windows và Linux container qua. Native doctor exit 0, báo riêng cấu hình AI còn thiếu.
- Rendered desktop 1440×1000, mobile 390×844 và catalog tablet 820×900: evidence, legacy, deep link CV cũ, history trang 2, import cuối tài liệu, focus/overflow; xem ảnh và đo hint contrast ≥4,5:1. Detector bốn file không có regex finding; source scan không thay thế rendered checks.
- PDF tổng hợp 38 claim/bốn trang: đã xem raster trang đầu/cuối, glyph tiếng Việt và URL dài. Linux fault test dùng image local + source mới và network tắt. Sau đó build Dockerfile hiện tại từ dependency lockfile, khởi động Compose với project/volume/ports riêng: migrate 001–011 từ DB rỗng, doctor/ready qua, 11/11 Linux domain/parser/PDF/renderer checks và test:integration/test:browser/test:reliability:browser đều qua. Đã dọn container/volume fixture riêng.

## Đo hữu hạn

Windows x64, Node 24.11.1, Intel i5-12500H, 16 logical CPU, RAM 15,6 GiB; Docker PG18.4 local. Fixture 200 jobs, 500 profile versions, 200 artifacts, 1.000 events, bốn task; 50 lần đọc tuần tự, concurrency phép đo là 1. Worker hai replica được kiểm riêng.
- Workspace trang đầu: 33.297 byte JSON; p50 12,75 ms, p95 15,53 ms.
- Bốn task: 759 byte; p50 0,95 ms, p95 1,30 ms.

Đo store + JSON serialization, không tính HTTP/internet/production. Không xóa lịch sử để đạt số đo; chỉ dọn owner do test tạo.

## Bảo toàn local

Fixture DB Docker 55433, web 3110/provider 3111 tách DB native 55432. Test ghi DB yêu cầu VC_TEST_DATABASE=1, tên DB test, loopback và current_database() phù hợp. Restore target phải khác và rỗng. Canary native chỉ đăng nhập/đọc dữ liệu có sẵn.

Trước migration native: pg_ctl xác nhận cluster dừng; cold-copy 2.182 tệp/88.438.373 byte và env vào thư mục ignored product/.local/backups/2026-12-06-pre-reliability. Sau 001–011: giữ nguyên 17 user, 15 profile versions, 66 saved jobs, 20 artifacts, một source document, 21 tasks và 392 catalog jobs. Tài khoản cá nhân sẵn có đăng nhập được, giữ bốn việc đã lưu, không có claim tự tạo. Live/ready đều 200; web production và worker mở lại ở 127.0.0.1:3100. Bản sao và secret không commit.

## CI remote và Gate còn chờ

Đạt **dùng thử local có kiểm chứng**, integration-ready cho AI. Chưa xác nhận dùng cá nhân với model thật hay beta đã kiểm chứng: chưa có endpoint/credential và phạm vi chi phí được cấp, transport Resend đã triển khai và kiểm bằng mock, nhưng gửi/nhận email thật còn chờ domain/key và phạm vi được phép. GitHub product CI và Compose hiện tại đã qua.

CV/nhận xét dùng fact nguyên văn; link model đề xuất cần người dùng đối chiếu, không tự chứng minh đáp ứng kỹ năng. Role so tên chính xác; relocation/lương thiếu nguồn giữ unknown. Chưa bật dịch/diễn đạt tự do. Playwright launch/PID discovery có timeout hữu hạn; fault injection tập trung PDF đang chạy. Không bảo đảm exactly-once provider khi crash; reservation gửi đi không được mặc định tính 0.

Hướng dẫn cài/chạy/budget/signup/backup/restore và API: [product/README.md](../product/README.md). Hợp đồng và phạm vi AI: [AI_CONTRACTS.md](AI_CONTRACTS.md). Không lấy fixture làm bằng chứng model thật.

GitHub product CI: https://github.com/tungnguyen2k5vp/VietCareer/actions/runs/47662344735 — success, gồm types/unit/build/migration/worker/pg_dump-restore/API/auth/browser/catalog. Live smoke được skipped đúng mặc định. Run đầu 47660658706 phát hiện thứ tự gán biến shell làm URL restore thành tên DB không tồn tại; đã sửa thứ tự ở 0f97e255 và chạy lại thành công. Upstream PR triage/labeler báo startup_failure, Dependency Review báo Forbidden từ API dependency graph; các automation upstream này ngoài phạm vi product và chưa được cấu hình lại. Không coi toàn bộ PR checks là xanh.

Rà soát cuối phát hiện thêm ranh giới tài khoản của tab cũ và phản hồi workspace đến muộn. Sửa bằng remount nội dung theo owner, reset/gate detail khi đổi owner, request generation cho workspace, version incoming tăng đơn điệu và X-Workspace-Owner làm precondition (không thay session authorization). Sau 409 tự tải snapshot mới; lỗi mạng có nút tải phiên bản máy chủ giữ draft. Điều hướng cùng màn hình không xóa cờ dirty. Browser bổ sung kiểm tài khoản A/B cùng số version, save trước focus, request out-of-order và same-view navigation.

Upgrade regression gate upstream còn dừng trước test vì fork origin không có release tag là ancestor của HEAD; không sửa gate upstream hoặc phát hành tag giả để làm xanh.

## Kiểm tra tiếp ngày 07/12/2026

Đã commit bộ regression tab tài khoản/phản hồi workspace bị sót staging, chạy lại reliability browser trên DB fixture sạch 001–011 thành công. CI 80306a63 phát hiện race ảnh chụp (scrollY 2 px sau thao tác bàn phím); sửa capture bằng chờ ba animation frame liên tiếp ở đúng 0, giới hạn năm giây, giữ nguyên assertion 0/overflow/focus.

Đã khai báo các đường dẫn fork sở hữu bằng config/local-paths.txt theo DATA_CONTRACT, đăng ký hai manifest product trong labeler và working-directory rõ cho step CI. Coverage 5.428 tracked paths, 63/63 test metadata liên quan và actionlint qua. Các lỗi README upstream được tái hiện giống nhau ở bdb330c8; không sửa README hoặc validator để bỏ gate. CI sản phẩm 30261a3c: https://github.com/tungnguyen2k5vp/VietCareer/actions/runs/47735212720 — success.

F2 có transport Resend native fetch cố định HTTPS, không redirect, timeout năm giây, plain text, không log email/link/key. Better Auth backgroundTasks giữ thời gian gửi email ra khỏi phản hồi request. Mock provider bị giữ chưa trả vẫn cho known/unknown email cùng response; outbox/token lifecycle và auth integration qua. Nâng unit thành 16/16, không skip; typecheck và production build qua. Chưa gọi Resend thật. Trần hiện tại là self-hosted Node; serverless cần lifecycle/durable queue.

Ngày 07/12/2026 09:28 (UTC+7), chạy catalog:sync thật trên danh mục native qua tám nguồn đã tích hợp: cả tám healthy, metadata cập nhật 386 tin (Bosch 203, Grab 55, QIMA 51, Avery Dennison 35, Axon 15, Renesas 12, Gameloft 9, Endava 6). Đây là thao tác sử dụng sản phẩm theo yêu cầu dữ liệu thật, tách khỏi fixture regression. Không gửi đơn ứng tuyển, không gọi AI; saved-job/profile snapshots không bị cập nhật theo catalog.
