// Runs after `vite build`.
//
// GitHub Pages can't do SPA fallback routing: any URL without a real file gets served as an
// HTTP 404, which Google treats as "page doesn't exist". This script writes a real
// dist/<route>/index.html for every route in src/router.tsx, with that page's own
// title / description / canonical / social tags baked in, so every URL answers 200.
// It also regenerates dist/sitemap.xml from the same route list.
//
// Each page's HTML also gets a plain-text summary inside <div id="root"> (headline, description,
// business contact info and a link to every page), plus BreadcrumbList structured data, and the
// FAQ page gets its full Q&A text and FAQPage structured data. Crawlers that don't run JavaScript
// (most AI crawlers) read this; browsers replace it with the real page the moment the app loads.
// All copy lives in src/seoMeta.json.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const SITE = 'https://servicetosecurity.com';

const template = readFileSync(join(dist, 'index.html'), 'utf8');
const meta = JSON.parse(readFileSync(join(root, 'src', 'seoMeta.json'), 'utf8'));
const routerSrc = readFileSync(join(root, 'src', 'router.tsx'), 'utf8');

const routes = [...routerSrc.matchAll(/path:\s*"([^"]+)"/g)]
  .map((m) => m[1])
  .filter((p) => p !== '*');

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const urlFor = (route) => SITE + (route === '/' ? '/' : route.replace(/\/?$/, '/'));

// Replace one tag's value; fail loudly if the template doesn't have it (so SEO can't silently break).
function swap(html, regex, replacement, label) {
  if (!regex.test(html)) throw new Error(`prerender: could not find ${label} in dist/index.html`);
  return html.replace(regex, replacement);
}


const stripBrand = (t) => t.split(' | ')[0];

const SECTION_LABELS = {
  about: 'About',
  medicare: 'Medicare',
  retirement: 'Retirement Planning',
  resources: 'Resources',
  contact: 'Contact',
};

// Pull the FAQ question/answer pairs straight out of the FAQ page source so they never go stale.
function readFaqs() {
  try {
    const src = readFileSync(join(root, 'src', 'pages', 'resources', 'Faq.tsx'), 'utf8');
    const re = /q:\s*"((?:[^"\\]|\\.)*)"\s*,\s*a:\s*"((?:[^"\\]|\\.)*)"/g;
    const out = [];
    for (const m of src.matchAll(re)) out.push({ q: JSON.parse(`"${m[1]}"`), a: JSON.parse(`"${m[2]}"`) });
    if (out.length === 0) console.warn('prerender: WARNING found no FAQ pairs in Faq.tsx, skipping FAQ markup');
    return out;
  } catch (e) {
    console.warn('prerender: WARNING could not read Faq.tsx, skipping FAQ markup (' + e.message + ')');
    return [];
  }
}
const faqs = readFaqs();

function navHtml() {
  const groups = {};
  for (const r of routes) {
    if (r === '/' || meta[r].canonical) continue;
    const key = r.split('/')[1];
    (groups[key] ||= []).push(r);
  }
  return Object.entries(groups)
    .map(([key, rs]) => {
      const items = rs.map((r) => `<li><a href="${urlFor(r)}">${esc(stripBrand(meta[r].title))}</a></li>`).join('');
      return `<h2>${esc(SECTION_LABELS[key] || key)}</h2><ul>${items}</ul>`;
    })
    .join('');
}

const contactHtml =
  '<h2>Service To Security</h2>' +
  '<p>Veteran-led Medicare and retirement planning in Trenton, Missouri, with Mike Thomas.</p>' +
  '<p>1039 Oklahoma Ave, Trenton, MO 64683<br>' +
  'Phone: <a href="tel:+18162481100">816-248-1100</a><br>' +
  'Email: <a href="mailto:mthomas@krs.insure">mthomas@krs.insure</a><br>' +
  'Hours: Monday to Friday, 9:00 AM to 5:00 PM. Saturday by appointment.</p>' +
  '<p>Service to Security is not affiliated with or endorsed by the U.S. government or the federal Medicare program.</p>';

function staticBody(route) {
  const m = meta[route];
  const faqHtml =
    route === '/resources/faq' && faqs.length
      ? '<h2>Questions and answers</h2>' + faqs.map((f) => `<h3>${esc(f.q)}</h3><p>${esc(f.a)}</p>`).join('')
      : '';
  return (
    '<div style="max-width:60rem;margin:0 auto;padding:1.5rem;font-family:Inter,system-ui,sans-serif;color:#1f2937">' +
    `<header><a href="${SITE}/">Service To Security</a></header>` +
    `<main><h1>${esc(stripBrand(m.title))}</h1><p>${esc(m.description)}</p>${faqHtml}</main>` +
    `<nav aria-label="Site pages">${navHtml()}</nav>` +
    `<footer>${contactHtml}</footer>` +
    '</div>'
  );
}

function jsonLdFor(route, canonical) {
  const m = meta[route];
  const blocks = [];
  if (route !== '/') {
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE + '/' },
        { '@type': 'ListItem', position: 2, name: stripBrand(m.title), item: canonical },
      ],
    });
  }
  if (route === '/resources/faq' && faqs.length) {
    blocks.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqs.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    });
  }
  return blocks
    .map((b) => `<script type="application/ld+json">${JSON.stringify(b).replace(/</g, '\\u003c')}</script>`)
    .join('\n  ');
}

function render(route) {
  const m = meta[route];
  const canonical = m.canonical ? SITE + m.canonical : urlFor(route);
  const title = esc(m.title);
  const desc = esc(m.description);
  let html = template;
  html = swap(html, /<title>[^<]*<\/title>/, `<title>${title}</title>`, '<title>');
  html = swap(html, /(<meta\s+name="description"\s+content=")[^"]*(")/, `$1${desc}$2`, 'meta description');
  html = swap(html, /(<link\s+rel="canonical"\s+href=")[^"]*(")/, `$1${canonical}$2`, 'canonical link');
  html = swap(html, /(<meta\s+property="og:title"\s+content=")[^"]*(")/, `$1${title}$2`, 'og:title');
  html = swap(html, /(<meta\s+property="og:description"\s+content=")[^"]*(")/, `$1${desc}$2`, 'og:description');
  html = swap(html, /(<meta\s+property="og:url"\s+content=")[^"]*(")/, `$1${canonical}$2`, 'og:url');
  html = swap(html, /(<meta\s+name="twitter:title"\s+content=")[^"]*(")/, `$1${title}$2`, 'twitter:title');
  html = swap(html, /(<meta\s+name="twitter:description"\s+content=")[^"]*(")/, `$1${desc}$2`, 'twitter:description');
  html = swap(html, /(<meta\s+name="twitter:url"\s+content=")[^"]*(")/, `$1${canonical}$2`, 'twitter:url');
  html = swap(html, /<div id="root"><\/div>/, `<div id="root">${staticBody(route)}</div>`, '<div id="root">');
  const ld = jsonLdFor(route, canonical);
  if (ld) html = swap(html, /<\/head>/, `  ${ld}\n</head>`, '</head>');
  return html;
}

// Every route must have SEO copy, and copy must be a sane length.
const problems = [];
for (const route of routes) {
  const m = meta[route];
  if (!m) { problems.push(`no entry in seoMeta.json for route ${route}`); continue; }
  if (m.title.length > 65) problems.push(`${route}: title is ${m.title.length} chars (keep it under ~60)`);
  if (m.description.length > 160) problems.push(`${route}: description is ${m.description.length} chars (keep it under 160)`);
}
for (const key of Object.keys(meta)) {
  if (!routes.includes(key)) problems.push(`seoMeta.json has "${key}" but router.tsx has no such route`);
}
if (problems.length) {
  console.error('prerender: SEO problems found:\n - ' + problems.join('\n - '));
  process.exit(1);
}

let written = 0;
for (const route of routes) {
  const html = render(route);
  if (route === '/') {
    writeFileSync(join(dist, 'index.html'), html);
  } else {
    const dir = join(dist, route);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.html'), html);
  }
  written++;
}

// Sitemap: skip pages whose canonical points somewhere else.
const today = new Date().toISOString().slice(0, 10);
const urls = routes
  .filter((r) => !meta[r].canonical)
  .map((r) => `  <url>\n    <loc>${urlFor(r)}</loc>\n    <lastmod>${today}</lastmod>\n  </url>`)
  .join('\n');
writeFileSync(
  join(dist, 'sitemap.xml'),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
);

console.log(`prerender: wrote ${written} pages and sitemap.xml (${routes.filter((r) => !meta[r].canonical).length} URLs)`);
