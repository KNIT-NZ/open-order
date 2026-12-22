/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The answer route shells out to the vendored P807CQ tree. Trace it into the server bundle.
  outputFileTracingIncludes: {
    "/api/ai/answer": ["./lib/p807cq/**/*", "./vendor/p807cq/**/*", "./data/authority/SR-SO-MAP-v1d.tsv"],
  },
}

export default nextConfig