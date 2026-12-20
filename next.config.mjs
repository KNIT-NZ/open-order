/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The answer route and the temporary python diagnostic shell out to the vendored P807CQ tree.
  outputFileTracingIncludes: {
    "/api/ai/answer": ["./lib/p807cq/**/*", "./vendor/p807cq/**/*"],
    "/api/internal/p807cq-python-diagnostic": ["./lib/p807cq/**/*", "./vendor/p807cq/**/*"],
  },
}

export default nextConfig