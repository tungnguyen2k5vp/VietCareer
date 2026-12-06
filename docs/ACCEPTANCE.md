# Nghiệm thu VietCareer AI

Bản nâng cấp ngày 06/12/2026: **dùng thử local có kiểm chứng**, AI integration-ready/pending-live-verification. Đối chiếu bdb330c8 trên nhánh reliability-upgrade. Chi tiết từng phát hiện, môi trường và giới hạn: [UPGRADE_PLAN.md](UPGRADE_PLAN.md).

| Gate | Bằng chứng đã chạy | Kết quả |
| --- | --- | --- |
| Baseline sạch | Worktree bdb330c8, lockfile riêng, types/unit/build | Qua, 9/9 unit, 0 skip. |
| Kiểu/build cuối | npm run typecheck; npm run build | Exit 0. |
| Unit/PDF/renderer | VC_PDF_TEST=1 npm test, Chromium local | 15 pass, 0 fail, 0 skip. PDF tiếng Việt nhiều trang và dọn process renderer treo thật. |
| Migration | test:migration và schema mới chạy lại | Sạch và 001–007 có dữ liệu lên 011; giữ snapshot. |
| API/worker | test:integration; test:worker | Fixture provider, hai replica, budget/queue/lease/retry/timeout/cancel/late result, PDF tay hết quota AI, owner isolation. |
| Restore | test:restore:pg; node --import tsx tests/restore.ts | PostgreSQL dump/restore thật, replay hai lần cho account/document/job/artifact; đối chứng còn. |
| Auth/beta | test:auth | Closed/invite/open, demo TTL/cleanup lặp/legacy protection, recovery one-time có hạn bằng outbox local. |
| Read model | test:pagination; test:read-model | Trang 20, order/owner/detail. 200 jobs/500 profiles/200 artifacts/1.000 events: workspace 33.297 B, poll bốn task 759 B. Timing chỉ store+serialization, xem plan. |
| Browser sản phẩm | test:browser; test:reliability:browser | Desktop/mobile: profile/JD/evidence/blocker/CV/edit/PDF/tracker/refresh/export/delete; hai tab/save trễ/409/mạng lỗi/import 120/history trang 2/legacy/deep link. |
| Catalog | test:catalog; test:catalog:browser với cache tổng hợp | Desktop/tablet/mobile, filter/source/owner/focus. Không gọi nguồn ngoài trong regression. |
| Giao diện/PDF | Xem rendered desktop/mobile và raster đầu/cuối PDF dài | Contrast/focus/overflow qua các view được kiểm; detector source chỉ regex và không thay browser. |
| Native canary | Cold backup → migrate → so số hàng → login/health/doctor | Giữ dữ liệu; tài khoản sẵn có giữ bốn saved jobs và không thêm claim. Health200, doctor exit0, AI thiếu được báo. |
| Linux hẹp | Doctor + renderer fault trong container local/source mới | Qua; chưa build/chạy Compose đầy đủ bản nâng cấp. |
| CI remote | product-ci.yml, actionlint và SHA action đối chiếu tag thật | Cấu hình xong; chưa có kết quả GitHub run trong phiên. |
| Live smoke | test:live chỉ với HTTP fixture, một request | Script qua; model thật chưa gọi. Workflow manual mặc định tắt, giới hạn input/output/time/request. |
| Email thật | Chưa cấu hình transport | Chưa kiểm; native UI báo recovery chưa sẵn có. |

Test ghi dữ liệu bắt buộc dùng DB fixture riêng và VC_TEST_DATABASE=1; không dùng DB native người dùng. Hướng dẫn và các scripts thật: [product/README.md](../product/README.md).

Gate kế tiếp: cấp endpoint/model và phạm vi chi phí để smoke thật; cấu hình/test transport recovery thật; chạy pipeline remote và Compose hiện tại ở môi trường đích trước beta. CV hiện giữ nguyên fact, ngôn ngữ đổi template; điểm không phải xác suất được tuyển. 392 tin native là snapshot từ lần đồng bộ cũ, không phải số việc đang tuyển được xác nhận hôm nay.

Các nghiệm thu bdb330c8 cũ (live catalog tám doanh nghiệp/Compose bản cũ) chỉ là lịch sử, không thay các gate còn chờ của bản nâng cấp.
