import RecoveryForm from "@/components/recovery-form";
import { recoveryConfigured } from "@/lib/auth-policy";

export const dynamic = "force-dynamic";

export default function ForgotPasswordPage() {
  return <main className="auth-form-area"><section className="auth-form-wrap">
    <h1>Quên mật khẩu</h1>
    {recoveryConfigured() ? <RecoveryForm /> : <p>Máy chủ chưa cấu hình khôi phục mật khẩu.</p>}
    <a href="/">Quay về đăng nhập</a>
  </section></main>;
}
