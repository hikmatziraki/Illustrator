import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  // MediaPipe files are generated third-party WASM/JS assets, not editor source.
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "public/selfie/**"]),
]);
