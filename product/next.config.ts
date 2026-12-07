import type { NextConfig } from "next";
const config: NextConfig = {
  agentRules: false,
  devIndicators: false,
  serverExternalPackages: ["pg", "playwright", "pdfjs-dist"],
  experimental: { proxyClientMaxBodySize: "6mb" },
  async headers() { return [{ source: "/(.*)", headers: [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "same-origin" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" }
  ] }, { source: "/auth/callback", headers: [
    { key: "Referrer-Policy", value: "no-referrer" }, { key: "Cache-Control", value: "no-store" },
  ] }]; }
};
export default config;
