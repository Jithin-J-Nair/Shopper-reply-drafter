import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The catalog is read from disk at request time (lib/catalog/catalog-repository.ts).
  // Make sure the CSV files are traced into serverless bundles on Vercel.
  outputFileTracingIncludes: {
    "/api/**": ["./data/**/*"],
    "/page": ["./data/**/*"],
  },
};

export default nextConfig;
