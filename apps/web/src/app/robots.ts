import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = (
    process.env.NEXT_PUBLIC_APP_URL || "https://selectyourclinic.com"
  ).replace(/\/+$/, "");

  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/discover", "/guide", "/privacy", "/security", "/cookies"],
        disallow: [
          "/admin",
          "/clinic-portal",
          "/guide-portal",
          "/vault",
          "/matches",
          "/compare",
          "/consultant-chat",
          "/settings",
          "/mfa",
          "/camera",
          "/api/",
        ],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
    host: baseUrl,
  };
}
