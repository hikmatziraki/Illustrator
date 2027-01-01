import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The VTracer glue is vendored ESM in src/lib/vtracer and spawns in a Web Worker.
  experimental: { optimizePackageImports: [] },
  // Next 16 blocks dev resources from alternate local origins by default.
  // Keep the preview and local Chromium checks on the same allowed origin set.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  async headers() {
    return [
      {
        source: "/vtracer_wasm_bg.wasm",
        headers: [{ key: "Content-Type", value: "application/wasm" }],
      },
    ];
  },
};

export default nextConfig;
