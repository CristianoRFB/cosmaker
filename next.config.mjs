import {feasibilityConfig} from './infrastructure/dogstar-spark/hosting/next-webpack.mjs';
/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  ...feasibilityConfig(),
  // Optional local Windows runner: avoid child-process pipes unavailable in some sandboxes.
  ...(process.env.COSMAKER_LOCAL_THREAD_WORKERS === 'true' ? {
    experimental: { workerThreads: true, webpackBuildWorker: false, cpus: 2 },
  } : {}),
  async headers() {
    return [{
      source: '/dogstar-storefront/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" },
        { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        { key: 'X-Robots-Tag', value: 'noindex' },
      ],
    }];
  },
};
export default nextConfig;
