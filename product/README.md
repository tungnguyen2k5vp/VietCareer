# VietCareer AI

Workspace tiếng Việt để quản lý hồ sơ có nguồn, lưu mô tả công việc, đánh giá độ phù hợp, chuẩn bị CV/thư và theo dõi ứng tuyển. [Phạm vi](../docs/PRODUCT_SCOPE.md) · [Nghiệm thu](../docs/ACCEPTANCE.md)

## Windows với PowerShell

Yêu cầu Node.js 24+, npm và Windows x64 cho PostgreSQL nhúng. Chạy các lệnh trong thư mục `product` từ checkout.

```powershell
npm ci
$env:PLAYWRIGHT_BROWSERS_PATH = '.local/playwright'
npx playwright install chromium
npm run db:local
```

Giữ cửa sổ PostgreSQL mở. Lần đầu chạy tạo `.env.local` với mật khẩu ngẫu nhiên và cluster `.local/postgres`. Project dùng cổng `55432`. Dừng bằng `Ctrl+C` trước khi bảo trì. Giữ bản sao `.env.local` ở nơi quản lý secret riêng.

Trong cửa sổ PowerShell thứ hai, từ `product`:

```powershell
npm run db:migrate
npm run worker
```

Trong cửa sổ thứ ba, từ `product`:

```powershell
npm run dev
```

Mở <http://127.0.0.1:3100> và đăng nhập bằng tài khoản hiện có, dùng mã mời, hoặc chọn **Trải nghiệm không gian demo** với hồ sơ/JD tổng hợp. Để dùng AI trực tiếp, đặt `AI_BASE_URL`, `AI_MODEL`, `AI_OUTPUT_TOKEN_PARAM` theo capability của endpoint (`max_tokens` hoặc `max_completion_tokens`) và `AI_API_KEY` nếu nhà cung cấp yêu cầu. Khởi động lại web và worker để nhận cấu hình. Giữ key trong `.env.local` hoặc kho bí mật của máy chủ. [Hợp đồng AI](../docs/AI_CONTRACTS.md)

`npm config get cache` cho biết vị trí cache npm. `PLAYWRIGHT_BROWSERS_PATH` đặt nơi lưu Chromium. Nếu cần đặt cluster khác khi khởi tạo PostgreSQL native, đặt `VC_DATA_DIR` trong môi trường shell trước `npm run db:local`. Lệnh lưu cluster con `postgres` trong thư mục đó. Khi dùng shell, đặt đường dẫn có dấu cách trong dấu ngoặc kép. Dung lượng cache mô hình và Docker volumes phụ thuộc runtime.

## Dùng gói ChatGPT trên bản local

Đặt `CHATGPT_PLAN_ENABLED=1` trong `.env.local`, giữ `BETTER_AUTH_URL=http://127.0.0.1:3100`, chạy migration rồi khởi động lại web và worker. Mở **Cài đặt → Continue with ChatGPT**, đăng nhập tài khoản ChatGPT, chọn đúng workspace và đồng ý cấp quyền. Chọn model từ danh sách tài khoản rồi bấm **Lưu model và sử dụng**. Đây là kết nối AI riêng, tài khoản đăng nhập VietCareer vẫn giữ nguyên.

Với seat Business Member, nhờ admin vào **Admin Console → Tenant settings → External access → VietCareer AI → Use ChatGPT plan: Allowed**, đồng thời kiểm tra phần **Usage limits → ChatGPT plan → Usage in other services**. Seat không tự cung cấp API key. Quyền chạy model chỉ được xác nhận khi tác vụ đầu tiên thành công; danh sách model không bảo đảm còn hạn mức.

Mỗi đăng ký ChatGPT có bản ghi riêng theo người dùng VietCareer và issued client ID; cùng email vẫn có thể là hai workspace. OAuth dùng PKCE, state một lần, nonce và ID token được kiểm chữ ký/issuer/audience/expiry/subject. Token chỉ lưu mã hóa tại máy chủ, không trả ra trình duyệt, snapshot tác vụ, log hay bản xuất. Giữ ổn định `BETTER_AUTH_SECRET`; đổi secret yêu cầu kết nối lại. Host ID và issued client ID phải được giữ qua lần khởi động lại; không sao chép host ID sang máy khác.

Preview này chỉ hỗ trợ callback HTTP loopback `127.0.0.1`, không thay bằng `localhost` hoặc triển khai website công khai. Responses dùng `store:false`, `stream:true`, kiểm kết thúc thành công và giữ kiểm chứng dữ kiện hiện có. Giới hạn 50 giây, 120 KB nội dung đầu ra và 512 KB luồng, hạn mức số yêu cầu/ngày và đồng thời vẫn áp dụng. **OpenAI chưa hỗ trợ trần token đầu ra cho luồng gói ChatGPT**; không dùng ngân sách token/chi phí API để giả định đã chặn mức dùng gói. Cột `provider_budget.tokens` chỉ dự trữ API, `plan_requests` đếm yêu cầu gói; ledger lưu usage thực trả về hoặc null khi chưa biết.

Ngắt/đổi kết nối hủy tác vụ ChatGPT đang chờ hoặc chạy và chặn kết quả đến muộn. Nếu thu hồi phiên từ xa chưa được xác nhận, giao diện hướng dẫn ngắt ứng dụng trong Cài đặt ChatGPT. Không có fallback API tính phí; chuyển sang cấu hình API là thao tác rõ ràng của người dùng. Xóa tài khoản chỉ xóa dữ liệu cục bộ; nên ngắt kết nối trước để yêu cầu thu hồi phiên trên OpenAI.

Kiểm thử dùng DB `vietcareer_test*` cách ly với `VC_TEST_DATABASE=1`: `npm run test:chatgpt` cần DB mới đã migrate và `CHATGPT_PLAN_ENABLED=1`; `npm run test:chatgpt:browser` cần web fixture. Không gọi model thật hoặc tái sử dụng token Codex trong các bài kiểm thử.

Tài liệu chính thức: [Sign in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [phiên và tài khoản](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions), [model và inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), [giới hạn preview](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

## Linux và container

Từ thư mục gốc của checkout, điền `POSTGRES_PASSWORD` và `BETTER_AUTH_SECRET` bằng hai giá trị hex ngẫu nhiên riêng trong `product/.env.local`. Với checkout mới có thể sao chép `product/.env.example` trước khi điền. Trên Linux, `openssl rand -hex 32` tạo một giá trị. Trên PowerShell với Node.js, `node -p "require('node:crypto').randomBytes(32).toString('hex')"` tạo một giá trị. Cổng web được bind vào loopback. Dừng web native trước khi chạy Compose trên cùng cổng.

```sh
docker compose --env-file product/.env.local -f compose.yaml config --quiet
docker compose --env-file product/.env.local -f compose.yaml up --build -d
docker compose --env-file product/.env.local -f compose.yaml ps
```

Compose chạy migration trước khi bật web/worker, dùng volume `postgres` chứa DB và tệp theo transaction, và giữ PostgreSQL trên mạng nội bộ. Lệnh dừng và giữ volume:

```sh
docker compose --env-file product/.env.local -f compose.yaml down
```

Live có thể truyền dữ liệu sang dịch vụ AI đã cấu hình. Khi tự triển khai ra ngoài máy, cấu hình reverse proxy TLS, origin công khai duy nhất, quản lý secret, bản sao mã hóa và chính sách egress để giới hạn kết nối nội bộ trước khi cấp quyền truy cập.

## Doctor và quản trị tài khoản

Chạy `npm run doctor` từ `product` sau khi khởi động DB, chạy migration và bật worker. Với Compose, chạy `docker compose --env-file product/.env.local -f compose.yaml exec worker npm run doctor` từ repo root. Lệnh kiểm Node.js, secret đã cấu hình, PostgreSQL, migration, file thực thi Chromium, worker heartbeat, cấu hình AI và quyền truy cập thư mục dữ liệu. Doctor chỉ đọc và không gọi model. Khi kiểm lỗi, xem `/api/health/live` cho tiến trình web và `/api/health/ready` cho kết nối DB/worker.

- `SIGNUP_MODE=closed` mặc định. Tài khoản đang có đăng nhập bình thường. `invite` yêu cầu mã mời một lần. `open` bật công khai và chỉ nên đặt chủ đích trong môi trường do bạn quản lý.
- `npm run beta:invite -- 24` tạo mã hạn 24 giờ. Cho phép đặt từ 1 đến 168 giờ. CLI hiển thị mã duy nhất để quản trị viên chuyển riêng cho người được mời. DB chỉ giữ hash, hạn và thời điểm dùng. Lệnh Compose tương ứng chạy từ repo root với `exec web npm run beta:invite -- 24`.
- Demo có tài khoản và phiên riêng, hết hạn sau 24 giờ. Giới hạn tạo 8 phiên mỗi phút và lưu tối đa 100 tài khoản demo mới cùng lúc. Lệnh `npm run demo:cleanup` dọn demo hết hạn, có thể chạy lặp hằng ngày và ghi sổ xóa để áp dụng lại khi restore. Bản cũ cho phép tài khoản thường tự chọn chế độ demo, nên các tài khoản cũ vẫn giữ nguyên dữ liệu và cần được quản trị viên xác nhận trước khi dọn. Demo hiện không chuyển thành tài khoản cá nhân.
- Để bật khôi phục mật khẩu, xác minh tên miền gửi trong Resend, đặt `RECOVERY_EMAIL_FROM` thành địa chỉ email trên tên miền đó và lưu `RESEND_API_KEY` trong kho bí mật hoặc `.env.local`. Đặt `BETTER_AUTH_URL` đúng với địa chỉ người dùng truy cập trước khi khởi động lại web. Khi thiếu cấu hình, giao diện báo khôi phục chưa khả dụng. Token hết hạn sau 15 phút, dùng một lần và hủy phiên cũ khi đổi mật khẩu. Bộ thử dùng `RECOVERY_TEST_OUTBOX` trên DB và web loopback riêng hoặc mô phỏng API Resend. Gửi và nhận email thật vẫn cần kiểm chứng với tên miền đã xác minh.

## Đồng bộ việc làm

Sau khi chạy migration, từ thư mục `product`, chạy một lần:

```sh
npm run catalog:sync
```

Với Compose, chạy từ thư mục gốc sau khi web khởi động:

```sh
docker compose --env-file product/.env.local -f compose.yaml exec web npm run catalog:sync
```

Mục **Khám phá việc làm** cũng có nút **Kiểm tra cập nhật**. Mỗi nguồn có thời gian chờ 15 phút giữa hai lần đồng bộ. Danh mục giới hạn ở các nguồn tuyển dụng công khai đã tích hợp và giữ các tin đã tải khi nguồn tạm thời lỗi. Tài khoản demo có thể xem danh mục. Dùng tài khoản thường để lưu việc làm vào hồ sơ ứng tuyển. [Nguồn và phạm vi dữ liệu](../docs/SOURCES.md)

## Hàng chờ, hạn mức và vận hành worker

- Web và các worker dùng cùng PostgreSQL và cùng biến giới hạn. Mặc định hàng chờ nhận 100 tác vụ toàn dịch vụ và tối đa 4 tác vụ đang chờ hoặc chạy cho mỗi tài khoản. Tác vụ có 10 phút để bắt đầu. Mỗi lượt chạy có 90 giây kể từ khi worker nhận việc. Worker mặc định chạy đồng thời 2 tác vụ mỗi tiến trình và tối đa 4 tác vụ toàn dịch vụ. Các giới hạn trong `.env.example` áp dụng cả Windows và Compose.
- Giới hạn AI theo ngày UTC mặc định là 20 yêu cầu thật mỗi tài khoản, tối đa 100 yêu cầu và 2 triệu token dự trù toàn dịch vụ, với 2 lượt gọi provider đồng thời. Worker giữ chỗ trong một transaction ngay trước khi gửi. Mỗi byte đầu vào và mỗi token đầu ra tối đa chiếm một đơn vị ngân sách dự trù. Hệ thống giải phóng chỗ đồng thời khi gọi xong. Khoản dự trù trong ngày vẫn được tính khi timeout, bị hủy hoặc thiếu số đo token. Khi tiến trình chết, chỗ đồng thời có thể giữ tới deadline. Một lần gọi lại sau khi lease hết hạn có thể phát sinh tính phí lần nữa.
- Chỉnh CV thủ công và xuất lại PDF dùng tài nguyên worker, không dùng hạn mức provider. Demo có hạn mức riêng 20 tác vụ mỗi tài khoản mỗi ngày. Nếu nhà cung cấp tính tiền theo token, đặt cả ba biến giá trong `.env.example` theo đơn giá trần cho đầu vào và đầu ra, kèm nguồn và phiên bản giá. Chi phí thực tế vẫn để trống khi provider chưa cung cấp. Hạn mức giá áp dụng từ số đơn vị dự trù trong ngày, vì vậy chỉ dùng một cấu hình giá nhất quán trên mọi replica.
- Mỗi tài khoản giữ tối đa 200 công việc, 2.500 sự kiện ứng tuyển, 500 phiên bản hồ sơ hoặc 25 MiB, 500 kết quả hoặc 64 MiB, 2.000 tác vụ hoặc 64 MiB snapshot, và 20 tệp nguồn hoặc 20 MiB. Khi chạm trần, thao tác tạo mới trả thông báo. Dữ liệu cũ tiếp tục đọc được. Lịch sử chỉ bị xóa theo thao tác xóa hoặc chính sách hết hạn tài khoản demo. Bản xuất lớn dừng với thông báo khi vượt ngưỡng ước lượng 32 MiB. Các PDF đã xác nhận và tệp nguồn vẫn tải riêng được.
- `/api/health/live` kiểm web trả lời. `/api/health/ready` cần PostgreSQL và heartbeat worker trong 30 giây. `npm run doctor` giúp phân biệt lỗi schema, worker, Chromium và cấu hình AI. Log worker gồm mã tác vụ, trạng thái, thời lượng, mã lỗi và số token khi có. Log heartbeat tóm tắt độ dài hàng chờ, thời gian chờ lâu nhất và số tác vụ gần đây thất bại.

Khi dừng có kế hoạch, ngừng nhận thao tác trên web rồi gửi `Ctrl+C` cho worker đang chạy ở cửa sổ riêng hoặc dừng các dịch vụ Compose. Chờ worker dừng trước khi sao lưu, restore hay nâng schema. Khởi động worker sau migration và kiểm readiness trước khi mở lại web cho người dùng. Nếu worker dừng đột ngột, lượt đang chạy có thể được nhận lại khi lease hết. Renderer và parser bị hủy khi mất lease. Nếu tài liệu lỗi tạm thời, có thể thử đọc lại từ bản nguồn đã lưu trong tối đa ba lượt chạy.

## Kiểm chứng

Trong `product`, chạy `npm run typecheck`, `npm test`, và `npm run build`. Sau khi cài Chromium, đặt `$env:VC_PDF_TEST = '1'` trên PowerShell trước `npm test` để chạy cả test PDF dài. CI sản phẩm chạy với PostgreSQL, provider giả lập loopback và Chromium. [Workflow](../.github/workflows/product-ci.yml)

Tạo DB PostgreSQL dùng một lần mang tên `vietcareer_test` hoặc `vietcareer_test_*` trên loopback, ví dụ cổng `55433`. Đặt `VC_TEST_DATABASE=1`, `DATABASE_URL` cho DB này, `BETTER_AUTH_URL=http://127.0.0.1:3110`, `BETTER_AUTH_SECRET` riêng và `SIGNUP_MODE=open` trong từng shell kiểm thử. Chạy `npm run db:migrate`. Tại các shell riêng, chạy worker với `node --import tsx scripts/worker.ts` và web tại cổng thử nghiệm với `node node_modules/next/dist/bin/next dev --hostname 127.0.0.1 --port 3110`. Để thử luồng AI, chạy `node tests/fixture-provider.mjs` riêng, và truyền `AI_BASE_URL=http://127.0.0.1:3111/v1`, `AI_MODEL=fixture`, `AI_OUTPUT_TOKEN_PARAM=max_tokens` và `AI_API_KEY=fixture-only` cho cả web lẫn worker.

Khi web và worker sẵn sàng, chạy `npm run test:auth`, `npm run test:pagination`, `npm run test:integration`, `npm run test:browser`. Dùng `npm run test:catalog:seed` để nạp danh mục tổng hợp, rồi chạy `npm run test:catalog` và `npm run test:catalog:browser`. Cấp DB riêng trống cho `npm run test:migration`, tải migration vào DB mới khác trước `npm run test:worker`, và dùng cặp DB dành riêng cho `npm run test:restore:pg` theo workflow. Dừng các tiến trình bằng `Ctrl+C` trong các shell đã mở. [Trạng thái nghiệm thu](../docs/ACCEPTANCE.md)

Live smoke chỉ chạy khi quản trị viên chủ động bật `live_smoke` trong workflow thủ công, hoặc đặt `VC_LIVE_MODEL_TEST=1` để chạy `npm run test:live`. Dùng hồ sơ/JD tổng hợp, một yêu cầu tối đa 8 KiB đầu vào, 4.096 token đầu ra và 45 giây. Trước khi chạy thật, đặt biến repository `VC_LIVE_AI_BASE_URL`, `VC_LIVE_AI_MODEL`, `VC_LIVE_AI_OUTPUT_TOKEN_PARAM` và secret `VC_LIVE_AI_KEY` nếu endpoint cần. Lượt chạy có thể phát sinh phí theo đơn giá nhà cung cấp. Ghi trạng thái riêng cho smoke với model thật và kiểm thử với fixture.

## Sao lưu và khôi phục

Giữ bản dump mã hóa ngoài checkout, giới hạn quyền đọc và định kỳ kiểm tra khôi phục. Trên Compose, dùng `pg_dump` và `pg_restore` trong container `db` với `-Fc`. Để di chuyển dump trên PowerShell, dùng `docker compose cp` giúp giữ nguyên byte. DB chứa cả tệp nguồn và PDF, vì vậy bản dump cũng chứa PII.

1. Lưu bản dump vào vùng bảo mật bằng `pg_dump -U vietcareer -Fc -f /tmp/vietcareer.dump vietcareer` trong container. Từ `product`, chạy `npm run db:deletions -- export /secure/new-deletions.json` với DB gốc. CLI yêu cầu đường dẫn mới. Lưu journal riêng khỏi bản dump, cập nhật sau các yêu cầu xóa và xuất lần cuối lúc dừng ghi. Nếu thiếu lịch sử xóa sau snapshot, giữ bản phục hồi cách ly đến khi đối chiếu đủ.
2. Dừng web và worker. Tạo DB staging mới và chạy `pg_restore --exit-on-error --no-owner -U vietcareer -d vietcareer_restore /tmp/vietcareer.dump`. Giữ DB staging cách ly khỏi người dùng và AI khi xác minh.
3. Chọn `DATABASE_URL` của **DB staging** trong môi trường shell hoặc container CLI. Từ thư mục `product`, chạy `npm run db:migrate` để áp dụng schema hiện tại, rồi chạy `npm run db:deletions -- replay /secure/new-deletions.json`. Journal v2 áp dụng lại xóa tài khoản, tài liệu nguồn, công việc đã lưu và dữ liệu dẫn xuất. Journal v1 vẫn đọc được và chỉ bao phủ tài khoản cùng tài liệu. Với yêu cầu xóa nguồn cũ trước migration `004`, chính sách replay bảo thủ cũng xóa claim liên quan. Journal mới nhất phải bao phủ các yêu cầu xóa sau thời điểm dump trước khi mở bản khôi phục.
4. Xóa session đã restore, chuyển các tác vụ thời điểm backup sang `cancelled` nếu chúng còn `queued` hoặc `running`, và quay vòng secret nếu cần. Xác minh tài khoản, nguồn, công việc và kết quả đã xóa đều vắng mặt. Thử tải một PDF đối chứng trước khi đổi DB đang phục vụ. Ưu tiên bản sửa schema tiếp theo khi nâng cấp gặp lỗi. Khôi phục bản dump chỉ trong DB riêng với journal cập nhật, vì đưa DB về snapshot cũ có thể làm mất các thay đổi sau dump.
