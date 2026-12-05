import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

/** UI-4: same-origin API paths. In production the reverse proxy does this instead (spec 011),
 * so a rewrite exists only when its service URL is set at build time. */
function apiRewrites() {
  const services = [
    { prefix: "/api/listing", url: process.env.LISTING_API_URL },
    { prefix: "/api/agent", url: process.env.AGENT_API_URL },
  ];
  return services
    .filter((service) => service.url)
    .map((service) => ({
      source: `${service.prefix}/:path*`,
      destination: `${service.url}/api/v1/:path*`,
    }));
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async rewrites() {
    return apiRewrites();
  },
};

export default withNextIntl(nextConfig);
