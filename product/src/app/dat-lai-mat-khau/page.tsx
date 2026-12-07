import RecoveryForm from "@/components/recovery-form";
import { recoveryConfigured } from "@/lib/auth-policy";

export default async function ResetPasswordPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return <main className="auth-form-area"><section className="auth-form-wrap">
    <h1>Đặt lại mật khẩu</h1>
    {recoveryConfigured() && typeof token === "string" && /^[A-Za-z0-9]{24}$/.test(token) ? <RecoveryForm token={token} />
      : <p>Không thể dùng liên kết này. <a href="/quen-mat-khau">Yêu cầu đặt lại mật khẩu</a></p>}
    <a href="/">Quay về đăng nhập</a>
  </section></main>;
}
