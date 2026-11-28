export function openGraphTags(input: {
  title: string;
  description: string;
  url: string;
  image?: string;
  imageWidth?: number;
  imageHeight?: number;
}): string {
  const tags = [
    meta("og:title", input.title),
    meta("og:description", input.description),
    meta("og:url", input.url),
    meta("og:type", "website"),
  ];
  if (input.image) {
    tags.push(meta("og:image", input.image));
    tags.push(meta("og:image:type", input.image.endsWith(".png") ? "image/png" : "image/svg+xml"));
    if (input.imageWidth && input.imageHeight) {
      tags.push(meta("og:image:width", String(input.imageWidth)));
      tags.push(meta("og:image:height", String(input.imageHeight)));
    }
    tags.push(named("twitter:card", "summary_large_image"));
    tags.push(named("twitter:image", input.image));
  }
  return tags.join("\n");
}

function meta(property: string, content: string): string {
  return `<meta property="${escapeAttr(property)}" content="${escapeAttr(content)}">`;
}

function named(name: string, content: string): string {
  return `<meta name="${escapeAttr(name)}" content="${escapeAttr(content)}">`;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}
