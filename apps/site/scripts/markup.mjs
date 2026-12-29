export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const TOKENS = /(\/\/[^\n]*|<!--[\s\S]*?-->)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(import|from|export|function|const|let|return|await|async|new|if|type)\b/g;

export function highlight(code) {
  let out = "";
  let at = 0;
  for (const m of code.matchAll(TOKENS)) {
    const cls = m[1] ? "c" : m[2] ? "s" : "k";
    out += `${esc(code.slice(at, m.index))}<span class="${cls}">${esc(m[0])}</span>`;
    at = m.index + m[0].length;
  }
  return out + esc(code.slice(at));
}

/** <code-block title="App.tsx">raw source</code-block>; the source needs no escaping. */
export const renderCode = (html) =>
  html.replace(/<code-block title="([^"]*)">\n?([\s\S]*?)\n?<\/code-block>/g, (_, title, code) =>
    `<figure class="code"><figcaption><span>${esc(title)}</span><button type="button" data-copy>Copy</button></figcaption><pre tabindex="0"><code>${highlight(code)}</code></pre></figure>`);

export const renderFaq = (faq) =>
  `<div class="faq">${faq.map(({ q, a }) => `<details><summary>${esc(q)}</summary><p>${a}</p></details>`).join("\n")}</div>`;

export function renderGallery(avatars, root, packDir) {
  return avatars.map((a) => {
    const file = a.id.replace(/^(real|stylized)-/, "");
    const look = a.category === "real" ? "Photoreal" : "Stylized";
    return `<li><button type="button" class="av" data-id="${a.id}" data-region="${a.region}" data-gender="${a.gender}" data-look="${a.category}">
<img src="${root}${packDir}/realistic/${file}/thumb.webp" alt="${look} ${a.gender} talking avatar, ${a.regionName}, number ${a.variant}" width="256" height="256" loading="lazy" decoding="async"><code>${a.id}</code></button></li>`;
  }).join("\n");
}
