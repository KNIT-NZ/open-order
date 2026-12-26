/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The answer route shells out to the vendored P807CQ tree and the pinned parser.
  // Trace both into the server bundle. The parser packages are files in this tree.
  outputFileTracingIncludes: {
    "/api/ai/answer": ["./lib/p807cq/**/*", "./vendor/p807cq/**/*", "./lib/ai/dependency_parser.py", "./vendor/spacy-3.8.21/**/*", "./vendor/cpython-3.13/**/*"],
  },
}

export default nextConfig