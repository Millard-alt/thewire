/* =============================================================================
   scripts/generate-sitemap.mjs — DYNAMIC SITEMAP GENERATION
   -----------------------------------------------------------------------------
   Generates public/sitemap.xml with all public pages and published articles.
   Runs at build time (npm run build:sitemap) and can be scheduled via cron.

   Requires Supabase env vars (VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY).
   ========================================================================== */

import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

/** Load env from .env.local or .env.example for local runs. */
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

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.warn('[generate-sitemap] Supabase credentials not found. Generating static sitemap only.');
}

const supabase = SUPABASE_URL && SUPABASE_ANON_KEY
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

const BASE_URL = 'https://thepulse.us.ci';

/** Static public pages that always exist. */
const STATIC_PAGES = [
  { path: '/', changefreq: 'daily', priority: 1.0 },
  { path: '/about', changefreq: 'monthly', priority: 0.8 },
  { path: '/credits', changefreq: 'monthly', priority: 0.5 },
  { path: '/gallery', changefreq: 'weekly', priority: 0.7 },
  { path: '/interviews', changefreq: 'weekly', priority: 0.8 },
  { path: '/podcasts', changefreq: 'weekly', priority: 0.8 },
  { path: '/videos', changefreq: 'weekly', priority: 0.8 },
  { path: '/videos-feed', changefreq: 'weekly', priority: 0.7 },
  { path: '/assignments', changefreq: 'weekly', priority: 0.7 },
  { path: '/contact', changefreq: 'yearly', priority: 0.5 },
  { path: '/privacy', changefreq: 'yearly', priority: 0.3 },
  { path: '/editorial-policy', changefreq: 'yearly', priority: 0.5 }
];

/** Format date as YYYY-MM-DD for sitemap lastmod. */
function formatDate(date) {
  const d = new Date(date);
  return d.toISOString().split('T')[0];
}

/** Fetch all published articles from Supabase. */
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

/** Generate article URL from ID + slugified title (articles table has no slug column). */
function slugify(title) {
  return String(title || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function articleUrl(article) {
  const slug = slugify(article.title);
  return `${BASE_URL}/news/${article.id}-${slug}`;
}

/** Generate sitemap XML. */
function generateSitemap(articles) {
  const urls = [];

  // Static pages
  for (const page of STATIC_PAGES) {
    urls.push({
      loc: `${BASE_URL}${page.path}`,
      changefreq: page.changefreq,
      priority: page.priority,
      lastmod: formatDate(new Date())
    });
  }

  // Articles
  for (const article of articles) {
    const lastmod = article.updated_at || article.published_at || new Date();
    urls.push({
      loc: articleUrl(article),
      changefreq: 'monthly',
      priority: 0.6,
      lastmod: formatDate(lastmod)
    });
  }

  // Build XML
  const urlEntries = urls.map(u => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${u.lastmod}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority.toFixed(1)}</priority>
  </url>`).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urlEntries}
</urlset>`;
}

/** Main entry point. */
async function main() {
  console.log('[generate-sitemap] Starting sitemap generation...');

  const articles = await fetchPublishedArticles();
  console.log(`[generate-sitemap] Found ${articles.length} published articles`);

  const sitemap = generateSitemap(articles);
  const outputPath = resolve(ROOT, 'dist', 'sitemap.xml');

  writeFileSync(outputPath, sitemap, 'utf8');
  console.log(`[generate-sitemap] Sitemap written to ${outputPath}`);
  console.log('[generate-sitemap] Done.');
}

main().catch(err => {
  console.error('[generate-sitemap] Fatal error:', err);
  process.exit(1);
});