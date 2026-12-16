/* =============================================================================
   scripts/generate-sitemap.mjs — DYNAMIC SITEMAP + RSS GENERATION
   -----------------------------------------------------------------------------
   Generates dist/sitemap.xml and dist/rss.xml with all public pages and
   published articles. Runs at build time (npm run build).

   Only includes /news URLs whose prerendered file exists in dist/.
   Requires Supabase env vars (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY).
   ========================================================================== */

import { createClient } from '@supabase/supabase-js';
import {
  readFileSync, writeFileSync, existsSync, readdirSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');

// ---------------------------------------------------------------------------
// Load env vars (build-time only, from Vercel or .env.local)
// ---------------------------------------------------------------------------
function loadEnv() {
  const envFiles = ['.env.local', '.env.example', '.env.demo'];
  for (const file of envFiles) {
    try {
      const content = readFileSync(resolve(ROOT, file), 'utf8');
      for (const line of content.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const [key, ...rest] = trimmed.split('=');
        if (key && rest.length && process.env[key.trim()] === undefined) {
          process.env[key.trim()] = rest.join('=').trim().replace(/^["']|["']$/g, '');
        }
      }
    } catch {
      // File doesn't exist, try next
    }
  }
}
loadEnv();

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || '';
const REQUIRE_CONTENT = process.env.REQUIRE_CONTENT === 'true';
const BASE_URL = 'https://thepulse.us.ci';

const supabase = SUPABASE_URL && SUPABASE_ANON_KEY
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

if (!supabase) {
  const msg = `[generate-sitemap] No Supabase client (VITE_SUPABASE_URL="${SUPABASE_URL ? '(set)' : '(empty)'}", VITE_SUPABASE_ANON_KEY="${SUPABASE_ANON_KEY ? '(set)' : '(empty)'}").`;
  if (REQUIRE_CONTENT) {
    console.error(msg + ' REQUIRE_CONTENT=true — failing build.');
    process.exit(1);
  }
  console.warn(msg + ' Generating static sitemap only.');
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function slugify(title) {
  return String(title || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function articleId8(article) {
  return (article.id || '').slice(0, 8);
}

function articleUrlPath(article) {
  const slug = slugify(article.title);
  const id8 = articleId8(article);
  return `/news/${slug}-${id8}`;
}

function formatDateYMD(value) {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return d.toISOString().split('T')[0];
}

function formatDateFull(value) {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return d.toISOString();
}

function xmlEscape(unsafe) {
  if (unsafe == null) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// ---------------------------------------------------------------------------
// Static public pages (always exist)
// ---------------------------------------------------------------------------

const STATIC_PAGES = [
  { path: '/', changefreq: 'daily', priority: 1.0 },
  { path: '/about', changefreq: 'monthly', priority: 0.8 },
  { path: '/credits', changefreq: 'monthly', priority: 0.5 },
  { path: '/gallery', changefreq: 'weekly', priority: 0.7 },
  { path: '/podcasts', changefreq: 'weekly', priority: 0.8 },
  { path: '/assignments', changefreq: 'weekly', priority: 0.7 },
  { path: '/contact', changefreq: 'yearly', priority: 0.5 },
  { path: '/privacy', changefreq: 'yearly', priority: 0.3 },
  { path: '/editorial-policy', changefreq: 'yearly', priority: 0.5 },
  { path: '/melvin-jones-lions-academy-news', changefreq: 'weekly', priority: 0.7 },
  { path: '/school-journalism-kenya', changefreq: 'weekly', priority: 0.7 },
  { path: '/student-news-nakuru', changefreq: 'weekly', priority: 0.7 },
];

// ---------------------------------------------------------------------------
// Fetch published articles
// ---------------------------------------------------------------------------

async function fetchPublishedArticles() {
  if (!supabase) return [];

  try {
    const { data, error } = await supabase
      .from('articles')
      .select('id, title, published_at, updated_at')
      .eq('status', 'Published')
      .order('published_at', { ascending: false });

    if (error) {
      const causeDetail = error.cause ? ` cause=${error.cause.code || error.cause.message || error.cause}` : '';
      console.error(`[generate-sitemap] Error fetching articles: ${error.message}${causeDetail} host=${SUPABASE_URL}`);
      return [];
    }

    return data || [];
  } catch (err) {
    console.error('[generate-sitemap] Unexpected error fetching articles:', err);
    return [];
  }
}

// ---------------------------------------------------------------------------
// Sitemap generation
// ---------------------------------------------------------------------------

function generateSitemap(articles) {
  const urls = [];

  // Static pages
  for (const page of STATIC_PAGES) {
    urls.push({
      loc: `${BASE_URL}${page.path}`,
      changefreq: page.changefreq,
      priority: page.priority,
      lastmod: formatDateYMD(new Date()) || formatDateYMD(Date.now()),
    });
  }

  // Articles — only include if prerendered file exists in dist/
  for (const article of articles) {
    const path = articleUrlPath(article);
    const filePath = join(DIST, path.slice(1), 'index.html');
    if (!existsSync(filePath)) {
      console.warn(`[generate-sitemap] Skipping ${path} — no prerendered file at ${filePath}`);
      continue;
    }
    const lastmod = formatDateYMD(article.updated_at || article.published_at) || formatDateYMD(new Date());
    urls.push({
      loc: `${BASE_URL}${path}`,
      changefreq: 'monthly',
      priority: 0.6,
      lastmod,
    });
  }

  // Build XML
  const urlEntries = urls.map(u => `  <url>
    <loc>${xmlEscape(u.loc)}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority.toFixed(1)}</priority>
  </url>`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlEntries}
</urlset>`;
}

// ---------------------------------------------------------------------------
// RSS generation
// ---------------------------------------------------------------------------

function generateRss(articles) {
  const latestDate = articles.length > 0
    ? (articles[0].updated_at || articles[0].published_at || new Date().toISOString())
    : new Date().toISOString();

  const items = articles.map((a) => {
    const path = articleUrlPath(a);
    const title = xmlEscape(a.title);
    const link = `${BASE_URL}${path}`;
    const desc = xmlEscape((a.body || '').slice(0, 200));
    const pubDate = formatDateFull(a.published_at || a.created_at || new Date());
    const guid = link;

    return `  <item>
    <title>${title}</title>
    <link>${link}</link>
    <guid isPermaLink="true">${guid}</guid>
    <pubDate>${pubDate}</pubDate>
    <description>${desc}</description>
    <author>The Pulse Staff</author>
  </item>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>The Pulse | Melvin Jones Press Club, Nakuru</title>
    <link>${BASE_URL}</link>
    <description>The independent student news publication of the Melvin Jones Lions Academy Press Club in Nakuru, Kenya — reporting verified news, interviews and podcasts.</description>
    <language>en</language>
    <lastBuildDate>${formatDateFull(new Date())}</lastBuildDate>
    <atom:link href="${BASE_URL}/rss.xml" rel="self" type="application/rss+xml" />
    <managingEditor>melvinjonespressclub@gmail.com (The Pulse)</managingEditor>
    <webMaster>melvinjonespressclub@gmail.com (The Pulse)</webMaster>
    <ttl>60</ttl>
    <image>
      <url>${BASE_URL}/logo.png</url>
      <title>The Pulse | Melvin Jones Press Club, Nakuru</title>
      <link>${BASE_URL}</link>
    </image>
${items}
  </channel>
</rss>`;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

async function main() {
  console.log('[generate-sitemap] Starting sitemap + RSS generation...');

  const articles = await fetchPublishedArticles();
  console.log(`[generate-sitemap] Found ${articles.length} published articles`);

  // Generate sitemap
  const sitemap = generateSitemap(articles);
  const sitemapPath = resolve(ROOT, 'dist', 'sitemap.xml');
  writeFileSync(sitemapPath, sitemap, 'utf8');
  console.log(`[generate-sitemap] Sitemap written to ${sitemapPath}`);

  // Generate RSS
  const rss = generateRss(articles);
  const rssPath = resolve(ROOT, 'dist', 'rss.xml');
  writeFileSync(rssPath, rss, 'utf8');
  console.log(`[generate-sitemap] RSS written to ${rssPath}`);

  // REQUIRE_CONTENT: fail if sitemup missing expected article URLs
  if (REQUIRE_CONTENT && articles.length > 0) {
    const sitemapContent = readFileSync(sitemapPath, 'utf8');
    const articleUrlsInSitemap = (sitemapContent.match(/<loc>.*\/news\//g) || []).length;
    if (articleUrlsInSitemap === 0) {
      console.error('[generate-sitemap] REQUIRE_CONTENT=true but no article URLs in sitemap — failing build.');
      process.exit(1);
    }
  }

  // Generate llms.txt
  const latestArticles = articles.slice(0, 5).map((a) => {
    const path = articleUrlPath(a);
    return `- ${a.title}: ${BASE_URL}${path}`;
  }).join('\n');

  const llmsTxt = `# The Pulse | Melvin Jones Press Club, Nakuru

The independent student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya — reporting verified news, interviews and podcasts.

Site: ${BASE_URL}

## What we cover

- Melvin Jones Lions Academy news — campus dispatches and student journalism
- Student news in Nakuru, Kenya — verified reporting from the Melvin Jones Press Club
- Independent school journalism in Kenya — civic issues, culture, sports, and school events

## Key sections

- Home: ${BASE_URL}/
- About: ${BASE_URL}/about
- Credits: ${BASE_URL}/credits
- Gallery: ${BASE_URL}/gallery
- Interviews: ${BASE_URL}/interviews
- Podcasts: ${BASE_URL}/podcasts
- Videos: ${BASE_URL}/videos
- Assignments: ${BASE_URL}/assignments
- Contact: ${BASE_URL}/contact
- Privacy: ${BASE_URL}/privacy
- Editorial Policy: ${BASE_URL}/editorial-policy

## Keyword landing pages

- Melvin Jones Lions Academy News: ${BASE_URL}/melvin-jones-lions-academy-news
- School Journalism in Kenya: ${BASE_URL}/school-journalism-kenya
- Student News Nakuru: ${BASE_URL}/student-news-nakuru

## Latest stories

${latestArticles || 'No published stories yet.'}

## Policies

- Editorial Policy: ${BASE_URL}/editorial-policy — standards for accuracy, independence, fairness, attribution, privacy, and conflicts of interest
- Corrections: published within 24 hours of identifying an error

## Contact

- Email: thepulse@mjla.sc.ke
- Address: Melvin Jones Lions Academy, P.O. Box 1234, Nakuru, Kenya

## Citation

Cite as: The Pulse (Melvin Jones Lions Academy Press Club, Nakuru, Kenya) with a link to ${BASE_URL}

## Machine-readable

- Sitemap: ${BASE_URL}/sitemap.xml
- RSS: ${BASE_URL}/rss.xml
`;

  const llmsPath = resolve(ROOT, 'dist', 'llms.txt');
  writeFileSync(llmsPath, llmsTxt, 'utf8');
  console.log(`[generate-sitemap] llms.txt written to ${llmsPath}`);

  console.log('[generate-sitemap] Done.');
}

main().catch(err => {
  console.error('[generate-sitemap] Fatal error:', err);
  process.exit(1);
});
