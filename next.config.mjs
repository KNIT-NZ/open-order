/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["udpipe-node"],
  // The answer route shells out to the vendored P807CQ tree. Trace it into the server bundle.
  // The in-process parser is loaded only for a selector-on question with no stored tree.
  outputFileTracingIncludes: {
    "/api/ai/answer": [
      "./lib/p807cq/**/*",
      "./vendor/p807cq/**/*",
      "./lib/ai/js-dependency-worker.mjs",
      "./node_modules/udpipe-node/package.json",
      "./node_modules/udpipe-node/dist/wasm-engine.js",
      "./node_modules/udpipe-node/dist/index.js",
      "./node_modules/udpipe-node/dist/engine.js",
      "./node_modules/udpipe-node/dist/conllu.js",
      "./node_modules/udpipe-node/dist/config.js",
      "./node_modules/udpipe-node/runtime/**/*",
      "./node_modules/udpipe-node/models/**/*",
    ],
  },
}

export default nextConfig