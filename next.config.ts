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
  // LangChain runtime packages are loaded by the test-run API on the server only.
  serverExternalPackages: [
    "deepagents",
    "langsmith",
    "langchain",
    "@langchain/core",
    "@langchain/langgraph",
    "@langchain/openai",
    "@langchain/anthropic",
    "@langchain/google",
    "@langchain/tavily",
    "@langchain/mcp-adapters",
    "@langchain/mistralai",
    "@langchain/groq",
    "@langchain/deepseek",
    "@langchain/xai",
    "@langchain/cerebras",
    "@langchain/cohere",
    "@langchain/perplexity",
    "@langchain/exa",
    "exa-js",
    "@langchain/community",
    "@langchain/classic",
    "@langchain/textsplitters",
    "duck-duck-scrape",
  ],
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
