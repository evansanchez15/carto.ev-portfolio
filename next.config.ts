import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

const baseConfig: NextConfig = {
  // The photo editor's Publish button checks the site with a production build into .next-publish,
  // (.next-publish.nosync), so it doesn't disturb the running dev server's .next.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // ...and type-checks with tsconfig.publish.json, which leaves out the dev server's .next/types.
  typescript: { tsconfigPath: process.env.NEXT_TSCONFIG || "tsconfig.json" },
  images: {
    // Only the widths our pages actually request (measured across 375–2560px at 1–3x), capped at
    // 2560. Every distinct width is a separate transformation and cache entry on Vercel. The
    // /cartography modal doesn't use these: it serves pre-generated 3840px WebPs unoptimized.
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 2560],
    imageSizes: [256, 384],
    // One quality (the default every <Image> already uses), so URLs can't multiply transformations.
    qualities: [75],
    // 31 days. The /cartography maps are public-path sources with no long cache headers, so with
    // the 60s default their optimized copies expired every minute and were re-transformed.
    minimumCacheTTL: 2678400,
  },
};

// The local photo editor (/admin, files named page.dev.tsx / route.dev.ts) only exists under
// `npm run dev`. Production builds don't know these extensions, so the editor and its file-writing
// API are never built or deployed.
export default function nextConfig(phase: string): NextConfig {
  if (phase !== PHASE_DEVELOPMENT_SERVER) return baseConfig;
  return { ...baseConfig, pageExtensions: ["dev.tsx", "dev.ts", "tsx", "ts", "jsx", "js"] };
}
