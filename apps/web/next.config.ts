import type { NextConfig } from "next";

const apiOrigin = process.env.API_INTERNAL_ORIGIN ?? "http://127.0.0.1:3001";
const s3Endpoint = (process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000").replace(
  /\/+$/,
  "",
);
const s3PublicBucket = process.env.S3_PUBLIC_BUCKET ?? "syc-public-media";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${apiOrigin}/api/v1/:path*`,
      },
      {
        source: "/health/:path*",
        destination: `${apiOrigin}/health/:path*`,
      },
      {
        source: "/public-media/:path*",
        destination: `${s3Endpoint}/${s3PublicBucket}/:path*`,
      },
    ];
  },
};

export default nextConfig;
