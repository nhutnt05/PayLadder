/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // No ESLint in this workspace; `pnpm typecheck` and `next build` type-check instead.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
