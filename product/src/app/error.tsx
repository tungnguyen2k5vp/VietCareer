"use client";
export default function ErrorPage({ reset }: { reset: () => void }) { return <main className="standalone"><h1>Không tải được không gian làm việc</h1><p>Hãy kiểm tra kết nối và thử lại. Dữ liệu đã lưu của bạn vẫn được giữ.</p><button className="button primary" onClick={reset}>Thử lại</button></main>; }
