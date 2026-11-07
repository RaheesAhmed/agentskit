import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
  // Vendored ESM deps of @langchain/langgraph-sdk (see scripts/postinstall.mjs)
  // must ship with their package.json markers.
  outputFileTracingIncludes: {
    "/api/run": ["./node_modules/@langchain/langgraph-sdk/package.json", "./node_modules/@langchain/langgraph-sdk/dist/node_modules/**/*"],
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
