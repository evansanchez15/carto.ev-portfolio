import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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

export default nextConfig;
