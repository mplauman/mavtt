import type { NextConfig } from "next";

// Static export served by the backend; see
// docs/decisions/2026-12-12-deployment-shape.md.
const nextConfig: NextConfig = {
  output: "export",
  // Don't let `next dev` write to the hand-maintained AGENTS.md.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
