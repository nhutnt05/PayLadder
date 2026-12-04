/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // No next/image in this app: switch the image optimizer (/_next/image) off entirely, so its
  // Next 14 advisories (RCE via AVIF/SVG, docs/SECURITY.md) have nothing to reach.
  images: { unoptimized: true },
  // No ESLint in this workspace; `pnpm typecheck` and `next build` type-check instead.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
