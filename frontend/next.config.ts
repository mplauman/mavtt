import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  productionBrowserSourceMaps: true,
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
