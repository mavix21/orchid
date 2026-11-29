import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequestUrl } from "@tanstack/react-start/server";

const publicOrigin = createIsomorphicFn()
  .server(() => getRequestUrl().origin)
  .client(() => window.location.origin);

interface PagePreview {
  title: string;
  description: string;
  path: string;
  image: string;
}

export const pagePreviewMeta = ({
  title,
  description,
  path,
  image,
}: PagePreview) => {
  const origin = publicOrigin();

  return [
    { title },
    { name: "description", content: description },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "Orchid" },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:url", content: `${origin}${path}` },
    { property: "og:image", content: `${origin}${image}` },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    { name: "twitter:card", content: "summary_large_image" },
  ];
};

export const linkPreviewMeta = (preview: PagePreview) => [
  ...pagePreviewMeta(preview),
  { name: "robots", content: "noindex, nofollow" },
];
