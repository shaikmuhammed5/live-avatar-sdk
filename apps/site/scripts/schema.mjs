import { SITE } from "./config.mjs";

const plain = (html) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");

export function structuredData({ page, url, pageUrl, image, version }) {
  const org = { "@type": "Organization", "@id": `${url}/#org`, name: SITE.name, url: `${url}/`, logo: { "@type": "ImageObject", url: `${url}/icon-512.png`, width: 512, height: 512 }, sameAs: [SITE.repo, SITE.npm] };
  const nodes = [org];
  if (page.path === "") {
    nodes.push(
      { "@type": "WebSite", "@id": `${url}/#site`, name: SITE.name, url: `${url}/`, description: page.description, inLanguage: "en", publisher: { "@id": org["@id"] } },
      {
        "@type": "SoftwareApplication", "@id": `${url}/#software`, name: SITE.name, description: page.description, url: `${url}/`, image,
        applicationCategory: "DeveloperApplication", operatingSystem: "Any modern web browser", softwareVersion: version,
        license: SITE.license, downloadUrl: SITE.npm, sameAs: [SITE.repo, SITE.npm],
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" }, publisher: { "@id": org["@id"] },
      },
    );
  } else {
    nodes.push({
      "@type": page.schema ?? "WebPage", "@id": `${pageUrl}#page`, url: pageUrl, name: page.heading, headline: page.heading, description: page.description, image,
      inLanguage: "en", datePublished: page.published, dateModified: page.updated,
      author: { "@type": "Person", name: SITE.author.name, url: SITE.author.url }, publisher: { "@id": org["@id"] },
      isPartOf: { "@type": "WebSite", name: SITE.name, url: `${url}/` },
    });
    const trail = [{ name: "Home", path: "" }, ...(page.path.startsWith("guides/") && page.path !== "guides/" ? [{ name: "Guides", path: "guides/" }] : []), { name: page.crumb, path: page.path }];
    nodes.push({ "@type": "BreadcrumbList", itemListElement: trail.map((t, i) => ({ "@type": "ListItem", position: i + 1, name: t.name, item: `${url}/${t.path}` })) });
  }
  if (page.faq) nodes.push({ "@type": "FAQPage", mainEntity: page.faq.map(({ q, a }) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: plain(a) } })) });
  return JSON.stringify({ "@context": "https://schema.org", "@graph": nodes }).replace(/</g, "\\u003c");
}
