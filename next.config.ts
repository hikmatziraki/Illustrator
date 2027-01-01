import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The VTracer glue is vendored ESM in src/lib/vtracer and spawns in a Web Worker.
  experimental: { optimizePackageImports: [] },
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
