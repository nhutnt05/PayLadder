/** @type {import('next').NextConfig} */
const nextConfig = {
  // NEXT_DIST_DIR lets a second build (CI, a check next to a running `next dev`) use its own folder.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  reactStrictMode: true,
  poweredByHeader: false,
  // No next/image in this app: switch the image optimizer (/_next/image) off entirely, so its
  // Next 14 advisories (RCE via AVIF/SVG, docs/SECURITY.md) have nothing to reach.
  images: { unoptimized: true },
  // No ESLint in this workspace; `pnpm typecheck` and `next build` type-check instead.
  eslint: { ignoreDuringBuilds: true },
  // The dashboard used to live at /console: keep old links and bookmarks working.
  async redirects() {
    return [{ source: "/console", destination: "/dashboard", permanent: true }];
  },
};

export default nextConfig;
