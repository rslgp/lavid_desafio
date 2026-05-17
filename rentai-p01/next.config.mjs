// CWE-693 — defense-in-depth security headers applied on every response.
// MUI emits inline <style> on SSR; Next inlines a small runtime script on
// page hydration. Both legitimately require 'unsafe-inline' for style and
// script under the current setup. Tightening further would need a nonce
// pipeline (next-mui ssr nonce or @next/third-parties); tracked as FUP-5.
//
// HSTS is set conditionally — only matters over HTTPS, so we let the
// cookie's `Secure` flag (already env-gated) and the deploy proxy decide.
// Sending HSTS on a plain-HTTP local dev page wedges Chrome's HSTS cache
// against localhost, breaking future http access.
//
// 'unsafe-eval' carve-out for development only: Next 14's React Refresh
// runtime (HMR) calls eval() in dist/compiled/@next/react-refresh-utils.
// Without it, every dev page hard-fails at the first WebSocket update
// with an EvalError. Production builds do NOT need it and must NOT have
// it — eval is a real CSP-bypass primitive for stored-XSS chains.
const IS_DEV = process.env.NODE_ENV !== 'production';
const SCRIPT_SRC = IS_DEV
  ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
  : "script-src 'self' 'unsafe-inline'";

const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options',        value: 'DENY' },
  { key: 'Referrer-Policy',        value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy',     value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      SCRIPT_SRC,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      // SSE + same-origin fetches only. No third-party endpoint dialled
      // from the browser — AI providers are called server-side.
      // Dev needs ws:/wss: for the HMR WebSocket the React Refresh
      // runtime opens to receive update notifications.
      IS_DEV ? "connect-src 'self' ws: wss:" : "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; '),
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Standalone output is required for Linux/Docker builds (CI + the
  // bundled Dockerfile) and ALSO sidesteps the legacy `_document` lookup
  // during page-data collection in Next 14.2 + pnpm. But the trace-files
  // step that copies the bundle uses `fs.symlink`, which requires
  // Administrator privileges on Windows (EPERM otherwise) — that breaks
  // `pnpm build` for evaluators on a stock Windows shell.
  //
  // Trade-off: make it opt-in via env. Default off → Windows local
  // builds succeed. CI and Docker set NEXT_OUTPUT_STANDALONE=1 to get
  // the runnable bundle.
  output: process.env.NEXT_OUTPUT_STANDALONE === '1' ? 'standalone' : undefined,
  experimental: {
    serverComponentsExternalPackages: ['better-sqlite3'],
  },
  webpack: (config) => {
    config.externals = config.externals || [];
    config.externals.push({ 'better-sqlite3': 'commonjs better-sqlite3' });
    return config;
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: SECURITY_HEADERS,
      },
    ];
  },
};
export default nextConfig;
