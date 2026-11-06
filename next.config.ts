import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
  },
  cacheComponents: true,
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
