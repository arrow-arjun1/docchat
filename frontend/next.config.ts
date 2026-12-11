import type { NextConfig } from "next";

// The browser only ever talks to this Next.js server; /api/* is forwarded to the Express backend.
// Same origin means the login cookie works without CORS and the backend port needn't be public.
const backend = process.env.BACKEND_URL ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
  experimental: {
    proxyTimeout: 120_000, // answers can take a while on large document sets
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
