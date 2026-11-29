/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    "/api/ai/answer": [
      "./data/reference/so-status-2026.json",
      "./data/reference/sr2023-so-refs.json",
      "./data/reference/so-amended-classes-r2.json",
    ],
  },
}

export default nextConfig