import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

// The website talks to the backend only through the API. In local work the API is proxied
// under the same origin, so the session cookie stays first-party.
const apiUrl = process.env.COAL_API_URL ?? 'http://127.0.0.1:4000';

const config: NextConfig = {
  transpilePackages: ['@coal/shared'],
  // So the site also works when opened as 127.0.0.1 in local work (otherwise the page doesn't hydrate).
  allowedDevOrigins: ['127.0.0.1'],
  // Without it the proxy below gives up after 30 seconds of silence. COAL's own build of a part may take
  // two minutes (`DESIGN_BUILD_TIMEOUT_MS`), its threads nearly two more, and another part can be first.
  experimental: { proxyTimeout: 300_000 },
  async rewrites() {
    return [{ source: '/api/v1/:path*', destination: `${apiUrl}/api/v1/:path*` }];
  },
};

export default createNextIntlPlugin('./src/i18n/request.ts')(config);
