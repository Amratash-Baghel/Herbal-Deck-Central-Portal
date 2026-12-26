import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        // Not no-referrer: a form sent before the page has loaded would carry
        // `Origin: null`, and Next.js refuses that (sign-in fails).
        { key: "Referrer-Policy", value: "same-origin" },
        { key: "Permissions-Policy", value: "geolocation=(), payment=(), usb=()" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
      ],
    }];
  },
  experimental: {
    serverActions: { bodySizeLimit: "6mb" },
    // A page opened or prefetched in the last 30s is shown again at once, from
    // this tab's memory only. Every save clears it (revalidatePath or refresh),
    // and so do alerts, chat reads and live board changes.
    staleTimes: { dynamic: 30, static: 30 },
  },
};

export default nextConfig;
