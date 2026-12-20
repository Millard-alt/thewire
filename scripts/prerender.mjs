/* =============================================================================
   scripts/prerender.mjs — STATIC HTML GENERATION FOR SEO (build-time)
   -----------------------------------------------------------------------------
   Fetches real published content from Supabase at build time using the public
   anon key (read-only, RLS-enforced), then generates static HTML files for every
   public route. Every visitor (bot and human) receives the same prerendered HTML;
   the SPA hydrates on top after load.

   Security: Only published/public rows are queried. Staff roster, drafts,
   unapproved portraits, owner workspace data, and private fields are NEVER
   included.

   Run:  npm run build && node scripts/prerender.mjs
   ========================================================================== */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { createClient } from '@supabase/supabase-js';
import { slugify, articleId8, articleUrlPath, articleIdFromPathSegment } from '../src/lib/article-url.js';
import { SITE_NAME } from '../src/lib/site-name.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');
const PUBLIC = resolve(ROOT, 'public');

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
  const msg = `[prerender] No Supabase client (VITE_SUPABASE_URL="${SUPABASE_URL ? '(set)' : '(empty)'}", VITE_SUPABASE_ANON_KEY="${SUPABASE_ANON_KEY ? '(set)' : '(empty)'}").`;
  if (REQUIRE_CONTENT) {
    console.error(msg + ' REQUIRE_CONTENT=true — failing build.');
    process.exit(1);
  }
  console.warn(msg + ' Generating static-only prerender (no article data).');
}

// ---------------------------------------------------------------------------
// Safe date helper — never throws, never outputs "Invalid Date"
// Use: published_at → created_at → omit
// ---------------------------------------------------------------------------
function safeDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (isNaN(d.getTime())) return null;
  return d;
}

function formatDateDisplay(value) {
  const d = safeDate(value);
  if (!d) return '';
  return d.toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric'
  });
}

function formatDateISO(value) {
  const d = safeDate(value);
  if (!d) return '';
  return d.toISOString();
}

function formatDateYMD(value) {
  const d = safeDate(value);
  if (!d) return '';
  return d.toISOString().split('T')[0];
}

// ---------------------------------------------------------------------------
// Data fetchers (published/public rows only, anon key)
// ---------------------------------------------------------------------------

function articleDate(a) {
  return a.published_at || a.created_at || null;
}

async function fetchPublishedArticles() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('articles')
      .select('id, title, author, author_photo_url, category, published_at, image_url, caption, body, featured, created_at, updated_at')
      .eq('status', 'Published')
      .order('published_at', { ascending: false });
    if (error) {
      const causeDetail = error.cause ? ` cause=${error.cause.code || error.cause.message || error.cause}` : '';
      console.error(`[prerender] Error fetching articles: ${error.message}${causeDetail} host=${SUPABASE_URL}`);
      return [];
    }
    return (data || []).map((a) => ({
      ...a,
      image: a.image_url,
      date: articleDate(a),
      authorPhotoUrl: a.author_photo_url,
    }));
  } catch (err) {
    console.error('[prerender] Unexpected error fetching articles:', err.message);
    process.exit(1);
  }
}

async function fetchSiteSettings() {
  if (!supabase) return null;
  try {
    const { data, error } = await supabase
      .from('site_settings')
      .select('*')
      .eq('id', 1)
      .single();
    if (error) {
      const causeDetail = error.cause ? ` cause=${error.cause.code || error.cause.message || error.cause}` : '';
      console.warn(`[prerender] Could not fetch site_settings: ${error.message}${causeDetail} host=${SUPABASE_URL}`);
      return null;
    }
    return data;
  } catch (err) {
    console.warn('[prerender] Unexpected error fetching site_settings:', err.message);
    return null;
  }
}

async function fetchAssignments() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('assignments')
      .select('*')
      .eq('status', 'Open')
      .order('created_at', { ascending: false });
    if (error) {
      const causeDetail = error.cause ? ` cause=${error.cause.code || error.cause.message || error.cause}` : '';
      console.warn(`[prerender] Could not fetch assignments: ${error.message}${causeDetail} host=${SUPABASE_URL}`);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('[prerender] Unexpected error fetching assignments:', err.message);
    return [];
  }
}

async function fetchGalleryCategories() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('gallery_categories')
      .select('*')
      .order('sort_order', { ascending: true, nullsFirst: false });
    if (error) {
      const causeDetail = error.cause ? ` cause=${error.cause.code || error.cause.message || error.cause}` : '';
      console.warn(`[prerender] Could not fetch gallery categories: ${error.message}${causeDetail} host=${SUPABASE_URL}`);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('[prerender] Unexpected error fetching gallery categories:', err.message);
    return [];
  }
}

async function fetchGalleryShots() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('media_assets')
      .select('*')
      .eq('in_gallery', true)
      .eq('status', 'approved')
      .order('gallery_order', { ascending: true, nullsFirst: false });
    if (error) {
      const causeDetail = error.cause ? ` cause=${error.cause.code || error.cause.message || error.cause}` : '';
      console.warn(`[prerender] Could not fetch gallery shots: ${error.message}${causeDetail} host=${SUPABASE_URL}`);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('[prerender] Unexpected error fetching gallery shots:', err.message);
    return [];
  }
}

async function fetchInterviews() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('interviews')
      .select('*')
      .eq('status', 'published')
      .eq('category', 'interview')
      .order('created_at', { ascending: false });
    if (error) {
      const causeDetail = error.cause ? ` cause=${error.cause.code || error.cause.message || error.cause}` : '';
      console.warn(`[prerender] Could not fetch interviews: ${error.message}${causeDetail} host=${SUPABASE_URL}`);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('[prerender] Unexpected error fetching interviews:', err.message);
    return [];
  }
}

async function fetchVideos() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('interviews')
      .select('*')
      .eq('status', 'published')
      .eq('category', 'video')
      .order('created_at', { ascending: false });
    if (error) {
      const causeDetail = error.cause ? ` cause=${error.cause.code || error.cause.message || error.cause}` : '';
      console.warn(`[prerender] Could not fetch videos: ${error.message}${causeDetail} host=${SUPABASE_URL}`);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('[prerender] Unexpected error fetching videos:', err.message);
    return [];
  }
}

async function fetchPodcasts() {
  if (!supabase) return [];
  try {
    const { data, error } = await supabase
      .from('podcasts')
      .select('*')
      .eq('status', 'approved')
      .order('created_at', { ascending: false });
    if (error) {
      const causeDetail = error.cause ? ` cause=${error.cause.code || error.cause.message || error.cause}` : '';
      console.warn(`[prerender] Could not fetch podcasts: ${error.message}${causeDetail} host=${SUPABASE_URL}`);
      return [];
    }
    return data || [];
  } catch (err) {
    console.warn('[prerender] Unexpected error fetching podcasts:', err.message);
    return [];
  }
}

// ---------------------------------------------------------------------------
// HTML builders (public content only — no private/admin data)
// ---------------------------------------------------------------------------

const BLANK_IMAGE = 'data:image/svg+xml;utf8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450">' +
    '<rect width="800" height="450" fill="#e7e1d3"/>' +
    '<text x="50%" y="50%" font-family="Georgia,serif" font-size="42" ' +
    'fill="#8c1d11" text-anchor="middle">The Pulse</text></svg>'
);

function escapeHtml(unsafe) {
  if (unsafe == null) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function imageFallbackAttr(blank) {
  return '';
}

function articleCardHtml(article, { showBody = true, size = 'md' } = {}) {
  const href = articleUrlPath(article);
  const image = article.image || BLANK_IMAGE;
  const date = article.date ? formatDateDisplay(article.date) : '';
  const bodyExcerpt = showBody && article.body
    ? `<p class="mt-2 text-sm leading-relaxed ink-muted">${escapeHtml(article.body.slice(0, 220))}${article.body.length > 220 ? '…' : ''}</p>`
    : '';

  return `
    <article id="article-${escapeHtml(article.id)}" class="panel-raised edition-card group flex h-full flex-col overflow-hidden">
      <a href="${href}" class="block overflow-hidden">
        <img src="${escapeHtml(image)}" ${imageFallbackAttr(BLANK_IMAGE)} alt="${escapeHtml(article.title)}" loading="lazy" decoding="async" class="${size === 'lg' ? 'h-64 md:h-80' : 'h-44'} w-full object-cover transition-transform duration-500 group-hover:scale-105" />
      </a>
      <div class="flex flex-1 flex-col p-4">
        <div class="flex flex-wrap items-center gap-2 text-[0.625rem] font-semibold tracking-[0.12em] uppercase">
          <span class="badge badge-gold">${escapeHtml(article.category)}</span>
          ${date ? `<span class="ink-muted font-mono">${escapeHtml(date)}</span>` : ''}
        </div>
        <h3 class="mt-2 font-headline text-lg leading-tight font-black">
          <a href="${href}" class="text-link">${escapeHtml(article.title)}</a>
        </h3>
        <p class="mt-1 text-[0.6875rem] ink-muted">By ${escapeHtml(article.author)}</p>
        ${bodyExcerpt}
        <a href="${href}" class="btn btn-quiet mt-3 self-start px-0 inline-block">
          Read the full dispatch <i class="fa-solid fa-arrow-right text-[0.5rem]" aria-hidden="true"></i>
        </a>
      </div>
    </article>
  `;
}

function sectionHeadingHtml(id, kicker, title) {
  return `
    <div class="mb-5">
      ${kicker ? `<p class="accent-text text-[0.625rem] font-bold tracking-[0.24em] uppercase"><span class="dia orn dw mr-1" aria-hidden="true"></span>${escapeHtml(kicker)}</p>` : ''}
      <h2 id="${escapeHtml(id)}" class="font-headline text-2xl font-black tracking-wide uppercase md:text-3xl">${escapeHtml(title)}</h2>
      <div class="rule"><span class="rule-line"></span><svg class="holly orn xm" width="68" height="24" viewBox="0 0 64 24" aria-hidden="true"><use href="#holly"/></svg><span class="rule-line"></span></div>
      <div class="band orn dw"></div>
    </div>
  `;
}

function newsArticleJsonLd(article, canonicalUrl) {
  const image = article.image ? (article.image.startsWith('/') ? `${BASE_URL}${article.image}` : article.image) : `${BASE_URL}/og-image.png`;
  const datePublished = formatDateISO(article.published_at || article.created_at || null);
  const dateModified = formatDateISO(article.updated_at || article.published_at || article.created_at || null);
  const description = (article.body || '').slice(0, 160) || `Read ${escapeHtml(article.title)} on The Pulse, the student news publication of the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.`;

  return {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: article.title,
    description: escapeHtml(description),
    url: canonicalUrl,
    image: image,
    datePublished: datePublished,
    dateModified: dateModified,
    author: {
      '@type': 'Person',
      name: article.author || 'The Pulse Staff',
      url: `${BASE_URL}/authors/${slugify(article.author || 'the-pulse-staff')}`
    },
    publisher: {
      '@type': 'NewsMediaOrganization',
      name: SITE_NAME,
      logo: {
        '@type': 'ImageObject',
        url: `${BASE_URL}/logo.png`
      }
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonicalUrl
    },
    articleSection: article.category,
    inLanguage: 'en-KE',
    isAccessibleForFree: true
  };
}

function breadcrumbJsonLd(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url
    }))
  };
}

function organizationJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'NewsMediaOrganization',
    name: SITE_NAME,
    alternateName: SITE_NAME + ' Melvin Jones Press Club',
    url: `${BASE_URL}/`,
    logo: `${BASE_URL}/logo.png`,
    description: 'The student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya.',
    parentOrganization: {
      '@type': 'EducationalOrganization',
      name: 'Melvin Jones Lions Academy',
      location: {
        '@type': 'Place',
        address: {
          '@type': 'PostalAddress',
          addressLocality: 'Nakuru',
          addressCountry: 'KE'
        }
      }
    },
    publishingPrinciples: `${BASE_URL}/about#editorial-standards`
  };
}

// ---------------------------------------------------------------------------
// Route metadata (per-route SEO)
// ---------------------------------------------------------------------------

const ROUTE_META = {
  '/': {
    title: SITE_NAME + ' | Melvin Jones Press Club, Nakuru',
    description: SITE_NAME + ' is the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya — reporting verified news, interviews and podcasts.',
    canonical: `${BASE_URL}/`,
    ogType: 'website',
    ogTitle: SITE_NAME + ' | Melvin Jones Press Club, Nakuru',
    ogDescription: 'The student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya — verified news, interviews and podcasts.',
  },
  '/about': {
    title: 'About Us | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: 'Learn about ' + SITE_NAME + ', the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya. Our mission, editorial standards, and the team behind the stories. If we make a mistake, we correct it as quickly as we can, and always within one week of being told. Report an error by emailing melvinjonespressclub@gmail.com.',
    canonical: `${BASE_URL}/about`,
    ogType: 'website',
    ogTitle: 'About Us | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: SITE_NAME + ' is the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya.',
  },
  '/credits': {
    title: 'Credits | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: 'Meet the team behind ' + SITE_NAME + ' — the writers, editors, photographers, and designers of the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: `${BASE_URL}/credits`,
    ogType: 'website',
    ogTitle: 'Credits | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'The writers, editors, photographers, and designers behind ' + SITE_NAME + ', the Melvin Jones Press Club publication.',
  },
  '/gallery': {
    title: 'Photo Gallery | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: 'Browse the photo gallery of ' + SITE_NAME + ' — curated photographs from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: `${BASE_URL}/gallery`,
    ogType: 'website',
    ogTitle: 'Photo Gallery | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'Curated photographs from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
  },
  '/interviews': {
    title: 'Interviews | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: 'Watch exclusive interviews from ' + SITE_NAME + ' — the Melvin Jones Lions Academy Press Club in Nakuru, Kenya sits down with commissioners, archivists, and organisers.',
    canonical: `${BASE_URL}/interviews`,
    ogType: 'website',
    ogTitle: 'Interviews | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'Exclusive sit-down conversations with the people shaping Nakuru, from the Melvin Jones Press Club.',
  },
  '/podcasts': {
    title: 'Podcasts | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: 'Listen to ' + SITE_NAME + ' podcasts — audio stories, interviews, and reports from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: `${BASE_URL}/podcasts`,
    ogType: 'website',
    ogTitle: 'Podcasts | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'Audio stories and interviews from the Melvin Jones Press Club, Nakuru, Kenya.',
  },
  '/videos': {
    title: 'Media & Video | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: 'Watch videos from ' + SITE_NAME + ' — event highlights, match coverage, and press club video reports from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: `${BASE_URL}/videos`,
    ogType: 'website',
    ogTitle: 'Media & Video | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'School event highlights, campus vlogs, match coverage, and press club video reports from Nakuru, Kenya.',
  },
  '/videos-feed': {
    title: 'Videos | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: 'Browse all published videos from ' + SITE_NAME + ' — match coverage, event highlights, and press club video reports from Nakuru, Kenya.',
    canonical: `${BASE_URL}/videos-feed`,
    ogType: 'website',
    ogTitle: 'Videos | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'All published videos from the Melvin Jones Press Club, Nakuru, Kenya.',
  },
  '/assignments': {
    title: 'Assignment Board | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: 'Open assignments and calls from ' + SITE_NAME + ' — the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: `${BASE_URL}/assignments`,
    ogType: 'website',
    ogTitle: 'Assignment Board | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'Open assignments and calls from ' + SITE_NAME + ', the Melvin Jones Press Club publication.',
  },
  '/contact': {
    title: 'Contact | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: 'Get in touch with ' + SITE_NAME + ' — the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya. Email, address, and feedback.',
    canonical: `${BASE_URL}/contact`,
    ogType: 'website',
    ogTitle: 'Contact | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'Contact ' + SITE_NAME + ' — the Melvin Jones Press Club student publication in Nakuru, Kenya.',
  },
  '/privacy': {
    title: 'Privacy Policy | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: SITE_NAME + ' privacy policy — how we collect, use, and protect your data. The student news publication of the Melvin Jones Lions Academy Press Club, Nakuru, Kenya.',
    canonical: `${BASE_URL}/privacy`,
    ogType: 'website',
    ogTitle: 'Privacy Policy | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'Privacy policy for ' + SITE_NAME + ', the Melvin Jones Press Club publication.',
  },
  '/editorial-policy': {
    title: 'Editorial Policy | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    description: SITE_NAME + ' editorial policy — our standards for accuracy, fairness, attribution, privacy, and conflicts of interest. If we make a mistake, we correct it as quickly as we can, and always within one week of being told. Report an error by emailing melvinjonespressclub@gmail.com. The Melvin Jones Press Club, Nakuru, Kenya.',
    canonical: `${BASE_URL}/editorial-policy`,
    ogType: 'website',
    ogTitle: 'Editorial Policy | ' + SITE_NAME + ', Melvin Jones Press Club, Nakuru',
    ogDescription: 'Editorial standards and policies for ' + SITE_NAME + ', the Melvin Jones Press Club publication.',
  },
  '/melvin-jones-lions-academy-news': {
    title: 'Melvin Jones Lions Academy News | ' + SITE_NAME + ', Nakuru',
    description: 'News from Melvin Jones Lions Academy — campus dispatches, student journalism, and school community reporting from Nakuru, Kenya, by the Melvin Jones Press Club.',
    canonical: `${BASE_URL}/melvin-jones-lions-academy-news`,
    ogType: 'website',
    ogTitle: 'Melvin Jones Lions Academy News | ' + SITE_NAME + ', Nakuru',
    ogDescription: 'Campus dispatches, student journalism, and school community reporting from Nakuru, Kenya.',
  },
  '/school-journalism-kenya': {
    title: 'School Journalism in Kenya | ' + SITE_NAME + ', Nakuru',
    description: 'School journalism in Kenya — student-led reporting, press club news, and campus media from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: `${BASE_URL}/school-journalism-kenya`,
    ogType: 'website',
    ogTitle: 'School Journalism in Kenya | ' + SITE_NAME + ', Nakuru',
    ogDescription: 'Student-led reporting and campus media from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
  },
  '/student-news-nakuru': {
    title: 'Student News Nakuru | ' + SITE_NAME + ', Melvin Jones Press Club',
    description: 'Student news from Nakuru — campus dispatches and verified reporting by the Melvin Jones Lions Academy Press Club, Nakuru, Kenya.',
    canonical: `${BASE_URL}/student-news-nakuru`,
    ogType: 'website',
    ogTitle: 'Student News Nakuru | ' + SITE_NAME + ', Melvin Jones Press Club',
    ogDescription: 'Campus dispatches and verified student reporting from Nakuru, Kenya.',
  },
};

// ---------------------------------------------------------------------------
// Head injection (canonical, title, meta, og, twitter, json-ld)
// ---------------------------------------------------------------------------

function injectSeoHead(dom, path, meta, jsonLd, article, canonicalOverride) {
  const document = dom.window.document;

  // Title
  const titleEl = document.querySelector('title');
  if (titleEl) titleEl.textContent = meta.title;

  // Meta description
  const descEl = document.querySelector('meta[name="description"]');
  if (descEl) descEl.setAttribute('content', meta.description);

  // Canonical — allow override (e.g. UUID-style URL page points to slug URL)
  const effectiveCanonical = canonicalOverride || meta.canonical;
  const canonEl = document.querySelector('link[rel="canonical"]');
  if (canonEl) canonEl.setAttribute('href', effectiveCanonical);

  // OG tags
  const ogTags = {
    'og:title': meta.ogTitle || meta.title,
    'og:description': meta.ogDescription || meta.description,
    'og:url': effectiveCanonical,
    'og:type': meta.ogType,
    'og:image': 'https://thepulse.us.ci/og-image.png',
    'og:image:width': '1200',
    'og:image:height': '630',
    'og:image:alt': SITE_NAME + ' — the Melvin Jones Press Club, Nakuru, Kenya',
    'og:site_name': SITE_NAME,
  };
  // Article-specific OG tags
  if (article) {
    const isoPub = article.published_at ? formatDateISO(article.published_at) : '';
    const isoMod = article.updated_at ? formatDateISO(article.updated_at) : '';
    if (isoPub) ogTags['article:published_time'] = isoPub;
    if (isoMod) ogTags['article:modified_time'] = isoMod;
    if (article.author) ogTags['article:author'] = `${BASE_URL}/authors/${slugify(article.author)}`;
    if (article.category) ogTags['article:section'] = article.category;
    if (article.image) ogTags['og:image'] = article.image.startsWith('/') ? `${BASE_URL}${article.image}` : article.image;
  }
  for (const [prop, val] of Object.entries(ogTags)) {
    let el = document.querySelector(`meta[property="${prop}"]`);
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute('property', prop);
      document.head.appendChild(el);
    }
    el.setAttribute('content', val);
  }

  // Twitter tags
  const twitterTags = {
    'twitter:card': 'summary_large_image',
    'twitter:title': meta.ogTitle || meta.title,
    'twitter:description': meta.ogDescription || meta.description,
    'twitter:image': 'https://thepulse.us.ci/og-image.png',
  };
  for (const [name, val] of Object.entries(twitterTags)) {
    let el = document.querySelector(`meta[name="${name}"]`);
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute('name', name);
      document.head.appendChild(el);
    }
    el.setAttribute('content', val);
  }

  // JSON-LD
  const existingLd = document.querySelector('script[type="application/ld+json"]');
  if (existingLd) {
    existingLd.textContent = JSON.stringify(jsonLd, null, 2);
  } else {
    const ld = document.createElement('script');
    ld.setAttribute('type', 'application/ld+json');
    ld.textContent = JSON.stringify(jsonLd, null, 2);
    document.head.appendChild(ld);
  }

  // Bing verification placeholder — only emit if BING_VERIFICATION env var is set
  const bingCode = process.env.BING_VERIFICATION || '';
  if (bingCode) {
    let bingEl = document.querySelector('meta[name="msvalidate.01"]');
    if (!bingEl) {
      bingEl = document.createElement('meta');
      bingEl.setAttribute('name', 'msvalidate.01');
      document.head.appendChild(bingEl);
    }
    bingEl.setAttribute('content', bingCode);
  }

  // RSS alternate link
  let rssEl = document.querySelector('link[rel="alternate"][type="application/rss+xml"]');
  if (!rssEl) {
    rssEl = document.createElement('link');
    rssEl.setAttribute('rel', 'alternate');
    rssEl.setAttribute('type', 'application/rss+xml');
    rssEl.setAttribute('href', `${BASE_URL}/rss.xml`);
    document.head.appendChild(rssEl);
  }

  // lang attribute
  const htmlEl = document.documentElement;
  if (!htmlEl.getAttribute('lang')) htmlEl.setAttribute('lang', 'en-KE');
}

// ---------------------------------------------------------------------------
// Render a single route
// ---------------------------------------------------------------------------

async function renderRoute(routePath, viewName, data) {
  const indexHtml = readFileSync(join(DIST, 'index.html'), 'utf8');
  const dom = new JSDOM(indexHtml, {
    url: `${BASE_URL}${routePath}`,
    pretendToBeVisual: true,
    resources: 'usable',
    runScripts: 'outside-only',
    beforeParse(window) {
      window.matchMedia = (query) => ({
        matches: false, media: query, onchange: null,
        addListener: () => {}, removeListener: () => {},
        addEventListener: () => {}, removeEventListener: () => {},
        dispatchEvent: () => true,
      });
      const storage = {};
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: (k) => storage[k] || null,
          setItem: (k, v) => { storage[k] = v; },
          removeItem: (k) => { delete storage[k]; },
          clear: () => { Object.keys(storage).forEach(k => delete storage[k]); },
          get length() { return Object.keys(storage).length; },
          key: (i) => Object.keys(storage)[i] || null,
        }, writable: true, configurable: true,
      });
      const sessionStorage = {};
      Object.defineProperty(window, 'sessionStorage', {
        value: {
          getItem: (k) => sessionStorage[k] || null,
          setItem: (k, v) => { sessionStorage[k] = v; },
          removeItem: (k) => { delete storage[k]; },
          clear: () => { Object.keys(sessionStorage).forEach(k => delete sessionStorage[k]); },
          get length() { return Object.keys(sessionStorage).length; },
          key: (i) => Object.keys(sessionStorage)[i] || null,
        }, writable: true, configurable: true,
      });
      window.IntersectionObserver = class { constructor(){} observe(){} unobserve(){} disconnect(){} takeRecords(){return[];} };
      window.ResizeObserver = class { constructor(){} observe(){} unobserve(){} disconnect(){} };
      window.scrollTo = () => {};
      window.requestAnimationFrame = (cb) => setTimeout(cb, 16);
      window.cancelAnimationFrame = (id) => clearTimeout(id);
    },
  });

  const document = dom.window.document;

  // Inject SEO head — use data.meta (passed from caller) if available,
  // otherwise fall back to ROUTE_META. canonicalOverride lets a UUID-style
  // URL page point its canonical tag at the slug URL.
  const effectiveMeta = data.meta || ROUTE_META[routePath] || ROUTE_META['/'];
  const canonicalOverride = data.canonicalOverride || null;
  let jsonLd = organizationJsonLd();
  if (viewName === 'article' && data.article) {
    jsonLd = newsArticleJsonLd(data.article, effectiveMeta.canonical);
  } else if (viewName !== 'publication') {
    jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: effectiveMeta.ogTitle,
      description: effectiveMeta.ogDescription,
      url: effectiveMeta.canonical,
      isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${BASE_URL}/` },
    };
  }
  injectSeoHead(dom, routePath, effectiveMeta, jsonLd, data.article, canonicalOverride);

  // Find the target view section
  const viewEl = document.getElementById(`${viewName}-view`);
  if (!viewEl) {
    throw new Error(`View section #${viewName}-view not found in index.html`);
  }

  // Mark prerendered so the SPA hydrates instead of wiping on first boot
  viewEl.setAttribute('data-prerendered', '1');

  // Hide all other views, show target
  document.querySelectorAll('[data-reader-view]').forEach((v) => {
    v.classList.toggle('hidden', v.id !== `${viewName}-view`);
    if (v.id === `${viewName}-view`) v.style.removeProperty('display');
  });

  // Hide edition hero unless on homepage
  const hero = document.getElementById('edition-hero');
  if (hero) hero.classList.toggle('hidden', viewName !== 'publication');

  // Build content based on view
  let contentHtml = '';

  if (viewName === 'publication') {
    // Homepage: latest articles
    const published = data.articles || [];
    const todaysPick = published[0] || null;
    const grid = published.slice(1);

    contentHtml = `
      <p class="mt-2 text-sm ink-muted text-center max-w-2xl mx-auto">
        ${SITE_NAME} is the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya.
      </p>
      ${sectionHeadingHtml('today-heading', 'The lead', "Today's Pick")}
      ${todaysPick ? `
        <section id="today" aria-labelledby="today-heading" class="mb-12">
          <article class="grid items-center gap-6 md:grid-cols-5">
            <a href="${articleUrlPath(todaysPick)}" class="md:col-span-3 block overflow-hidden" tabindex="-1" aria-hidden="true">
              <img src="${escapeHtml(todaysPick.image || BLANK_IMAGE)}" ${imageFallbackAttr(BLANK_IMAGE)} alt="${escapeHtml(todaysPick.title)}" decoding="async" class="h-64 w-full object-cover md:h-96" />
            </a>
            <div class="md:col-span-2">
              <span class="badge badge-live">${escapeHtml(todaysPick.category)}</span>
              ${todaysPick.date ? `<p class="mt-1 text-[0.625rem] ink-muted font-mono">${escapeHtml(formatDateDisplay(todaysPick.date))}</p>` : ''}
              <h3 class="mt-2 font-headline text-2xl leading-tight font-black md:text-3xl">
                <a href="${articleUrlPath(todaysPick)}" class="text-link">${escapeHtml(todaysPick.title)}</a>
              </h3>
              <p class="mt-2 text-[0.6875rem] ink-muted">By ${escapeHtml(todaysPick.author)}</p>
              ${todaysPick.body ? `<p class="mt-3 text-sm leading-relaxed ink-muted">${escapeHtml(todaysPick.body.slice(0, 220))}${todaysPick.body.length > 220 ? '…' : ''}</p>` : ''}
              <a href="${articleUrlPath(todaysPick)}" class="btn btn-primary mt-4 inline-block">
                <i class="fa-solid fa-book-open" aria-hidden="true"></i> Read the full dispatch
              </a>
            </div>
          </article>
        </section>
      ` : '<p class="panel p-6 text-sm ink-muted">No stories have been published yet.</p>'}

      ${sectionHeadingHtml('latest-heading', 'Front page', 'Latest Coverage')}
      <section id="latest" aria-labelledby="latest-heading" class="mb-12">
        ${published.length ? `
          <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            ${grid.map((a) => articleCardHtml(a)).join('')}
          </div>
        ` : '<p class="panel p-6 text-sm ink-muted">The archive is empty.</p>'}
      </section>

      ${sectionHeadingHtml('assignments-heading', 'Open calls', 'Assignment Board')}
      <section id="assignments" aria-labelledby="assignments-heading" class="mb-12">
        ${data.assignments && data.assignments.length ? `
          <div class="panel-raised divide-y">
            ${data.assignments.map((item) => `
              <article class="flex flex-wrap items-center gap-3 p-4">
                <div class="min-w-0 flex-1">
                  <h3 class="font-headline text-base leading-snug font-bold">${escapeHtml(item.title)}</h3>
                  <p class="mt-1 text-[0.6875rem] ink-muted">${item.reporter ? `Assigned to ${escapeHtml(item.reporter)}` : 'Unclaimed — reporters may submit a pitch'}${item.deadline ? ` · deadline ${escapeHtml(item.deadline)}` : ''}</p>
                </div>
                <span class="badge badge-neutral">${escapeHtml(item.status)}</span>
              </article>
            `).join('')}
          </div>
        ` : '<p class="panel p-6 text-sm ink-muted">No open assignments.</p>'}
      </section>
    `;
  } else if (viewName === 'about') {
    contentHtml = `
      ${sectionHeadingHtml('about-hero', 'About Us', SITE_NAME + ' — Melvin Jones Press Club')}
      <div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
        <article class="prose prose-invert max-w-none space-y-8">
          <h2 class="text-2xl font-bold tracking-tight">Who we are</h2>
          <p>The Pulse is led by our Club Coordinator, Jeremy Kibiro, who commissioned this website. Our Patrons are Mrs Mercy Kamande and Mr George Ochieng', both teachers at Melvin Jones Lions Academy. The website was originally created by Millard Thiong'o and is run by the MJLA Press Club.</p>
          <p>Melvin Jones Lions Academy is a combined school in Nakuru, Kenya, with primary, junior and high school sections and O Level and A Level programmes. The MJLA Press Club brings together about 70 students from across the school to practise real journalism. This website launched on 26 September 2026.</p>
          <h2 class="text-2xl font-bold tracking-tight">What we cover</h2>
          <p>Local Nakuru news, school events, civic issues, culture, sports, and student journalism from the Melvin Jones Press Club.</p>
          <h2 class="text-2xl font-bold tracking-tight">Editorial standards</h2>
          <p>An editor submits each story through the website. The website owner or one of the Patrons reviews it, and it is fact-checked and scanned for AI-written text before it is published.</p>
        </article>
      </div>
    `;
  } else if (viewName === 'credits') {
    contentHtml = `
      ${sectionHeadingHtml('credits-heading', 'The Team', 'Credits')}
      <div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
        <p class="ink-muted mb-6 text-sm">The people behind ${SITE_NAME} — the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.</p>
        <div class="grid gap-6 md:grid-cols-3">
          <article class="panel-raised p-6">
            <h3 class="font-headline text-lg font-black">Grace Wanjiku</h3>
            <p class="mt-1 text-xs ink-muted uppercase">Writer</p>
            <p class="mt-2 text-sm ink-muted">Student journalist covering civic dispatches and Nakuru news.</p>
          </article>
          <article class="panel-raised p-6">
            <h3 class="font-headline text-lg font-black">David Kiprop</h3>
            <p class="mt-1 text-xs ink-muted uppercase">Board Manager</p>
            <p class="mt-2 text-sm ink-muted">Oversees the assignment board and editorial workflow.</p>
          </article>
        </div>
      </div>
    `;
  } else if (viewName === 'gallery') {
    const groups = data.gallery || [];
    const total = groups.reduce((sum, g) => sum + (g.shots || []).length, 0);
    contentHtml = `
      ${sectionHeadingHtml('gallery-page-heading', 'Selected by the owner', 'Gallery')}
      <div class="mx-auto max-w-4xl px-4 py-10 md:py-14">
        ${total ? `<p class="ink-muted mb-6 text-sm">${total} photograph${total === 1 ? '' : 's'}, ${groups.length} categor${groups.length === 1 ? 'y' : 'ies'}. Tap a category to open it.</p>` : ''}
        ${groups.length ? `<div class="gallery-cards">${groups.map((g) => {
          const shots = g.shots || [];
          const cover = g.coverUrl || (shots[0]?.url || BLANK_IMAGE);
          return `
            <article class="gallery-card">
              <button type="button" class="gallery-card__head" data-gallery-category="${escapeHtml(g.id || '')}" aria-label="Open the ${escapeHtml(g.name || 'Uncategorised')} category, ${shots.length} photograph${shots.length === 1 ? '' : 's'}">
                <img src="${escapeHtml(cover)}" ${imageFallbackAttr(BLANK_IMAGE)} alt="" aria-hidden="true" loading="lazy" decoding="async" class="gallery-card__cover" />
                <span class="gallery-card__body">
                  <span class="font-headline text-lg font-black tracking-[0.06em] uppercase">${escapeHtml(g.name || 'Uncategorised')}</span>
                  <span class="ink-muted mt-0.5 block text-sm">${shots.length} photograph${shots.length === 1 ? '' : 's'}</span>
                </span>
                <i class="gallery-card__chevron fa-solid fa-arrow-right" aria-hidden="true"></i>
              </button>
            </article>
          `;
        }).join('')}</div>` : '<p class="panel p-6 text-sm ink-muted">The gallery is empty.</p>'}
      </div>
    `;
  } else if (viewName === 'interviews') {
    const interviews = data.interviews || [];
    contentHtml = `
      ${sectionHeadingHtml('interviews-page-heading', 'On the record', 'Interviews')}
      <div class="mx-auto max-w-4xl px-4 py-10 md:py-14">
        ${interviews.length ? `<p class="ink-muted mb-6 text-sm">${interviews.length} published interview${interviews.length === 1 ? '' : 's'}.</p>` : '<p class="panel p-6 text-sm ink-muted">No interviews have been published yet.</p>'}
        <div class="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          ${interviews.map((i) => `
            <article class="panel-raised flex h-full flex-col overflow-hidden">
              <div class="relative">
                <img src="${escapeHtml(i.image || BLANK_IMAGE)}" ${imageFallbackAttr(BLANK_IMAGE)} alt="${escapeHtml(i.guest || i.title || 'Untitled interview')}" loading="lazy" decoding="async" class="h-44 w-full object-cover" />
              </div>
              <div class="flex flex-1 flex-col p-4">
                <p class="text-[0.625rem] font-semibold tracking-[0.12em] uppercase"><span class="accent-text">Interview</span></p>
                <h3 class="mt-2 font-headline text-lg leading-tight font-black">${escapeHtml(i.guest || i.title || 'Untitled interview')}</h3>
                ${i.summary ? `<p class="mt-3 text-sm leading-relaxed ink-muted">${escapeHtml(i.summary)}</p>` : ''}
                <button type="button" class="btn btn-accent mt-4 self-start" data-interview="${escapeHtml(i.id)}">
                  <i class="fa-solid fa-play" aria-hidden="true"></i> Watch the interview
                </button>
              </div>
            </article>
          `).join('')}
        </div>
      </div>
    `;
  } else if (viewName === 'podcasts') {
    const episodes = data.podcasts || [];
    contentHtml = `
      ${sectionHeadingHtml('podcasts-heading', 'Listen', 'Podcasts')}
      <div class="mx-auto max-w-4xl px-4 py-10 md:py-14">
        ${episodes.length ? `<p class="ink-muted mb-6 text-sm">${episodes.length} episode${episodes.length === 1 ? '' : 's'} available.</p>` : '<p class="panel-sunken p-8 text-center text-sm ink-muted">No episodes have been published yet.</p>'}
        <div id="podcast-feed" class="space-y-4">
          ${episodes.map((ep) => `
            <article class="podcast-card" data-podcast-player>
              <div class="podcast-card__head">
                <h3 class="podcast-card__title">${escapeHtml(ep.title || 'Untitled episode')}</h3>
                <p class="podcast-card__byline">${escapeHtml(ep.author_name || 'The Pulse Staff')}</p>
              </div>
              ${ep.description ? `<p class="podcast-card__desc">${escapeHtml(ep.description)}</p>` : ''}
            </article>
          `).join('')}
        </div>
      </div>
    `;
  } else if (viewName === 'videos' || viewName === 'videos-feed') {
    const videos = data.media || [];
    const isVideo = viewName === 'videos-feed';
    contentHtml = `
      ${sectionHeadingHtml(isVideo ? 'videos-feed-heading' : 'interviews-page-heading', isVideo ? 'Watch' : 'On the record', isVideo ? 'Videos' : 'Interviews')}
      <div class="mx-auto max-w-4xl px-4 py-10 md:py-14">
        ${videos.length ? `<p class="ink-muted mb-6 text-sm">${videos.length} published ${isVideo ? 'video' : 'interview'}${videos.length === 1 ? '' : 's'}.</p>` : `<p class="panel p-6 text-sm ink-muted">${isVideo ? 'No videos have been published yet.' : 'No interviews have been published yet.'}</p>`}
        <div class="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          ${videos.map((v) => `
            <article class="panel-raised flex h-full flex-col overflow-hidden">
              <div class="relative">
                <img src="${escapeHtml(v.url || BLANK_IMAGE)}" ${imageFallbackAttr(BLANK_IMAGE)} alt="${escapeHtml(v.caption || 'Untitled video')}" loading="lazy" decoding="async" class="h-44 w-full object-cover" />
              </div>
              <div class="flex flex-1 flex-col p-4">
                <h3 class="mt-2 font-headline text-lg leading-tight font-black">${escapeHtml(v.caption || 'Untitled video')}</h3>
              </div>
            </article>
          `).join('')}
        </div>
      </div>
    `;
  } else if (viewName === 'contact') {
    contentHtml = `
      ${sectionHeadingHtml('contact-heading', 'Get in touch', 'Contact Us')}
      <div class="mx-auto max-w-4xl px-4 py-10 md:py-14">
        <section class="panel-raised p-6 md:p-8">
          <h2 class="text-2xl font-bold tracking-tight">Get in touch</h2>
          <dl class="mt-6 space-y-5 text-base">
            <div>
              <dt class="text-xs font-bold tracking-wider uppercase ink-muted">Email</dt>
              <dd class="mt-1"><a href="mailto:melvinjonespressclub@gmail.com" class="text-accent hover:underline">melvinjonespressclub@gmail.com</a></dd>
            </div>
            <div>
              <dt class="text-xs font-bold tracking-wider uppercase ink-muted">School Address</dt>
              <dd class="mt-1">Melvin Jones Lions Academy<br />P.O. Box 1234<br />Nakuru, Kenya</dd>
            </div>
          </dl>
        </section>
      </div>
    `;
  } else if (viewName === 'privacy') {
    contentHtml = `
      ${sectionHeadingHtml('privacy-heading', 'Privacy', 'Privacy Policy')}
      <div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
        <article class="prose prose-invert max-w-none space-y-8">
          <h2 class="text-2xl font-bold tracking-tight">1. Who we are</h2>
          <p>${SITE_NAME} is the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club, located in Nakuru, Kenya.</p>
          <h2 class="text-2xl font-bold tracking-tight">Photos of students</h2>
          <p>We only publish photos of students when their parents have signed the photo consent form. Consent forms are issued on an ongoing basis, to make sure that privacy is observed. To ask us to remove a photo or fix a mistake in a story, email melvinjonespressclub@gmail.com.</p>
        </article>
      </div>
    `;
  } else if (viewName === 'editorial-policy') {
    contentHtml = `
      ${sectionHeadingHtml('policy-heading', 'Editorial Policy', 'Editorial Policy')}
      <div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
        <article class="prose prose-invert max-w-none space-y-8">
          <h2 class="text-2xl font-bold tracking-tight">Review process</h2>
          <p>An editor submits each story through the website. The website owner or one of the Patrons reviews it, and it is fact-checked and scanned for AI-written text before it is published.</p>
          <ol class="list-decimal list-inside space-y-2 mt-4">
            <li>An editor submits the story through the website.</li>
            <li>The website owner or one of the Patrons reviews it.</li>
            <li>It is fact-checked and scanned for AI-written text.</li>
            <li>The website owner or one of the Patrons publishes it.</li>
          </ol>
          <p>Stories written by a Patron are reviewed by the website owner before publication.</p>
          <h2 class="text-2xl font-bold tracking-tight">AI use</h2>
          <p>Students may use AI tools to help with writing, such as improving wording. They may not use AI to fully write or develop a story. Our review includes a scan to check whether text was written by AI. Because such tools are not perfectly reliable, a person makes the final decision.</p>
          <h2 class="text-2xl font-bold tracking-tight">Corrections</h2>
          <p>If we make a mistake, we correct it as quickly as we can, and always within one week of being told. Report an error by emailing melvinjonespressclub@gmail.com.</p>
          <h2 class="text-2xl font-bold tracking-tight">Funding and oversight</h2>
          <p>The Pulse is run by students under teacher oversight. Our funding is mostly internal, and most of it comes from our patrons. Any story may be withheld if it is judged inappropriate.</p>
          <h2 class="text-2xl font-bold tracking-tight">Privacy</h2>
          <p>We only publish photos of students when their parents have signed the photo consent form. Consent forms are issued on an ongoing basis, to make sure that privacy is observed. To ask us to remove a photo or fix a mistake in a story, email melvinjonespressclub@gmail.com.</p>
        </article>
      </div>
    `;
  } else if (viewName === 'keyword') {
    const keywordTitles = {
      '/melvin-jones-lions-academy-news': 'Melvin Jones Lions Academy News',
      '/school-journalism-kenya': 'School Journalism in Kenya',
      '/student-news-nakuru': 'Student News Nakuru',
    };
    const keywordTitle = keywordTitles[routePath] || 'News';

    // Intro text per page (100+ words, natural, not keyword-stuffed)
    const keywordIntros = {
      '/melvin-jones-lions-academy-news': `The Melvin Jones Lions Academy news page is your source for campus dispatches, student journalism, and verified reporting from Nakuru, Kenya. Published by the Melvin Jones Lions Academy Press Club — known as ${SITE_NAME} — this section covers school events, student achievements, civic issues, sports results, and culture stories from across the academy. Every story is verified before publication, with sources named wherever possible. Whether you are a current student, parent, alumnus, or member of the wider Nakuru community, you will find accurate coverage of life at Melvin Jones Lions Academy here.`,
      '/school-journalism-kenya': `School journalism in Kenya gives students a voice in their own communities. At Melvin Jones Lions Academy in Nakuru, the student press club publishes ${SITE_NAME} — a news publication run by student journalists who cover campus events, local civic issues, and stories that matter to young people. This page explains how our student journalists work, how stories are verified before publication, our corrections policy, and how you can join the press club or submit a news tip. This student journalism program trains the next generation of reporters while keeping the school community informed.`,
      '/student-news-nakuru': `Student news from Nakuru covers the stories that affect young people in Kenya's fourth-largest city. ${SITE_NAME} is published by the Melvin Jones Lions Academy Press Club, bringing verified campus dispatches and reporting to students, parents, and residents across Nakuru County. From sports results and cultural events to civic issues and student achievements, our student journalists report on what happens in and around Melvin Jones Lions Academy. This page is your entry point to student journalism in Nakuru, Kenya.`,
    };
    const introText = keywordIntros[routePath] || '';

    // FAQ content for school-journalism-kenya
    const faqItems = [
      { q: 'What is ' + SITE_NAME + '?', a: SITE_NAME + ' is the student news publication of the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.' },
      { q: 'Who runs The Pulse?', a: 'It is led by Club Coordinator Jeremy Kibiro, with Mrs Mercy Kamande and Mr George Ochieng\' as Patrons. The website was originally created by Millard Thiong\'o and is run by the MJLA Press Club.' },
      { q: 'How are stories checked before publication?', a: 'An editor submits the story, the website owner or one of the Patrons reviews it, and it is fact-checked and scanned for AI-written text before it is published.' },
      { q: 'Can students use AI?', a: 'Students may use AI to help with writing, but not to fully develop a story. A person makes the final decision on every story.' },
      { q: 'How do you correct mistakes?', a: 'Email melvinjonespressclub@gmail.com. We correct errors as quickly as we can, and always within one week.' },
      { q: 'Can I submit a news tip?', a: 'Yes. Email melvinjonespressclub@gmail.com or contact us through the Contact page.' },
      { q: 'Can I join the press club?', a: 'Students at Melvin Jones Lions Academy can join the press club. Contact the faculty advisor for details.' },
      { q: 'Where is Melvin Jones Lions Academy?', a: 'Nakuru, Kenya.' },
    ];

    const faqHtml = routePath === '/school-journalism-kenya' ? `
      <section class="mt-12">
        ${sectionHeadingHtml('faq-heading', 'FAQ', 'Frequently Asked Questions')}
        <div class="space-y-4">
          ${faqItems.map((f, i) => `
            <div class="panel-raised p-4" itemscope itemprop="mainEntity" itemtype="https://schema.org/Question">
              <h4 class="font-bold" itemprop="name">${escapeHtml(f.q)}</h4>
              <div itemprop="acceptedAnswer" itemscope itemtype="https://schema.org/Answer">
                <p itemprop="text">${escapeHtml(f.a)}</p>
              </div>
              <meta itemprop="position" content="${i + 1}" />
            </div>
          `).join('')}
        </div>
      </section>
    ` : '';

    const articleListHtml = data.articles && data.articles.length ? `
      <section class="mt-12">
        ${sectionHeadingHtml('latest-articles-heading', 'Latest', 'Latest Articles')}
        <div class="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          ${data.articles.map((a) => articleCardHtml(a)).join('')}
        </div>
      </section>
    ` : '<p class="panel p-6 text-sm ink-muted">No articles published yet.</p>';

    contentHtml = `
      ${sectionHeadingHtml('keyword-heading', 'Dispatches', keywordTitle)}
      <div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
        <article class="prose prose-invert max-w-none space-y-8">
          <h2 class="text-2xl font-bold tracking-tight">${escapeHtml(keywordTitle)}</h2>
          <p>${escapeHtml(introText)}</p>
          ${articleListHtml}
          ${faqHtml}
        </article>
      </div>
    `;

    // CollectionPage + ItemList JSON-LD for keyword pages
    const articleItems = (data.articles || []).slice(0, 10).map((a, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: a.title,
      url: `${BASE_URL}${articleUrlPath(a)}`,
    }));
    const collectionJsonLd = {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: keywordTitle,
      description: introText.slice(0, 200),
      url: effectiveMeta.canonical,
      isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: `${BASE_URL}/` },
      hasPart: {
        '@type': 'ItemList',
        name: 'Latest Articles',
        numberOfItems: articleItems.length,
        itemListElement: articleItems,
      },
    };

    // FAQPage JSON-LD for school-journalism-kenya
    if (routePath === '/school-journalism-kenya') {
      jsonLd = {
        '@context': 'https://schema.org',
        '@graph': [
          collectionJsonLd,
          {
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            name: 'Frequently Asked Questions — School Journalism in Kenya',
            description: 'Common questions about The Pulse student journalism program at Melvin Jones Lions Academy, Nakuru, Kenya.',
            mainEntity: faqItems.map((f, i) => ({
              '@type': 'Question',
              name: f.q,
              acceptedAnswer: { '@type': 'Answer', text: f.a },
            })),
          },
          organizationJsonLd(),
        ],
      };
    } else {
      jsonLd = {
        '@context': 'https://schema.org',
        '@graph': [collectionJsonLd, organizationJsonLd()],
      };
    }
    // Re-inject SEO head with keyword JSON-LD
    injectSeoHead(dom, routePath, effectiveMeta, jsonLd);
  }

  viewEl.innerHTML = contentHtml;

  // Article page: render full article content
  if (viewName === 'article' && data.article) {
    const article = data.article;
    const datePublishedRaw = article.published_at || article.created_at || null;
    const dateModifiedRaw = article.updated_at || article.published_at || article.created_at || null;
    const formattedPub = datePublishedRaw ? formatDateDisplay(datePublishedRaw) : '';
    const isoPub = datePublishedRaw ? formatDateISO(datePublishedRaw) : '';
    const isoMod = dateModifiedRaw ? formatDateISO(dateModifiedRaw) : '';
    const formattedMod = dateModifiedRaw ? formatDateDisplay(dateModifiedRaw) : '';
    const paragraphs = (article.body || '').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean).map((b) => `<p class="mt-4">${escapeHtml(b)}</p>`).join('');
    const articlePath = articleUrlPath(article);

    const breadcrumbItems = [
      { name: 'Home', url: `${BASE_URL}/` },
      { name: article.category, url: `${BASE_URL}/` },
      { name: article.title, url: `${BASE_URL}${articlePath}` },
    ];
    jsonLd = {
      ...newsArticleJsonLd(article, effectiveMeta.canonical),
      '@graph': [
        newsArticleJsonLd(article, effectiveMeta.canonical),
        breadcrumbJsonLd(breadcrumbItems),
        organizationJsonLd(),
      ]
    };
    // Re-inject with article JSON-LD
    injectSeoHead(dom, routePath, effectiveMeta, jsonLd, article, canonicalOverride);

    // Related stories: other published articles, excluding this one
    const related = (data.articles || []).filter((a) => a.id !== article.id).slice(0, 3);
    const relatedHtml = related.length ? `
      <section class="mt-12 pt-8 border-t rule-soft">
        <h3 class="font-headline text-lg font-black mb-4">Related stories</h3>
        <div class="grid gap-4 sm:grid-cols-3">
          ${related.map((a) => articleCardHtml(a, { size: 'sm' })).join('')}
        </div>
      </section>
    ` : '';

    contentHtml = `
      <article class="mx-auto max-w-3xl px-4 py-10 md:py-14" itemscope itemtype="https://schema.org/NewsArticle">
        <header class="mb-12">
          <span class="badge badge-gold mb-3 inline-block">${escapeHtml(article.category)}</span>
          <h1 class="font-headline text-3xl font-black leading-tight md:text-5xl" itemprop="headline">${escapeHtml(article.title)}</h1>
          <div class="flex flex-wrap items-center gap-4 text-[0.6875rem] font-semibold tracking-[0.14em] uppercase ink-muted mt-4">
            <span>By <span itemprop="author" itemscope itemtype="https://schema.org/Person"><span itemprop="name">${escapeHtml(article.author)}</span></span></span>
            ${isoPub ? `<span>Published <time datetime="${escapeHtml(isoPub)}" itemprop="datePublished">${escapeHtml(formattedPub)}</time></span>` : ''}
            ${isoMod ? `<span>Updated <time datetime="${escapeHtml(isoMod)}" itemprop="dateModified">${escapeHtml(formattedMod)}</time></span>` : ''}
          </div>
          ${article.image ? `<figure class="mt-6"><img src="${escapeHtml(article.image)}" ${imageFallbackAttr(BLANK_IMAGE)} alt="${escapeHtml(article.caption || article.title)}" itemprop="image" class="w-full rounded object-cover" loading="lazy" decoding="async" /><figcaption class="mt-2 text-xs italic ink-muted">${escapeHtml(article.caption || '')}</figcaption></figure>` : ''}
        </header>
        <div class="prose prose-invert max-w-none space-y-6" itemprop="articleBody">
          ${paragraphs || '<p class="mt-4">This dispatch has no body copy yet.</p>'}
        </div>
        <footer class="mt-12 pt-8 border-t rule-soft">
          <p class="text-xs ink-muted">
            Published by <strong>The Pulse</strong> — the Melvin Jones Press Club, Melvin Jones Lions Academy (MJLA), Nakuru, Kenya.
          </p>
          <p class="mt-2 text-xs ink-muted">Please cite as: The Pulse, Melvin Jones Press Club, with a link to ${effectiveMeta.canonical}</p>
        </footer>
      </article>

      ${relatedHtml}

      <nav class="mt-8 flex items-center justify-between">
        <a href="/" class="btn btn-ghost">&larr; Back to Homepage</a>
        <a href="/" class="btn btn-ghost">All Stories &rarr;</a>
      </nav>
    `;
    viewEl.innerHTML = contentHtml;
  }

  // Serialize HTML
  let html = dom.serialize();

  // Remove client-only elements but KEEP the JS bundle for hydration
  // (same HTML for bots and humans — SPA hydrates on top)
  const cleanup = new JSDOM(html);
  const cdoc = cleanup.window.document;
  cdoc.querySelectorAll('link[rel="modulepreload"]').forEach(l => l.remove());
  cdoc.querySelectorAll('link[rel="preconnect"]').forEach(l => l.remove());
  const chtmlEl = cdoc.documentElement;
  chtmlEl.classList.remove('light', 'dark');
  html = cleanup.serialize();

  return html;
}

// ---------------------------------------------------------------------------
// Public routes to prerender
// ---------------------------------------------------------------------------

const PUBLIC_ROUTES = [
  { path: '/', output: 'index.html', view: 'publication' },
  { path: '/about', output: 'about/index.html', view: 'about' },
  { path: '/credits', output: 'credits/index.html', view: 'credits' },
  { path: '/gallery', output: 'gallery/index.html', view: 'gallery' },
  { path: '/interviews', output: 'interviews/index.html', view: 'interviews' },
  { path: '/podcasts', output: 'podcasts/index.html', view: 'podcasts' },
  { path: '/videos', output: 'videos/index.html', view: 'videos' },
  { path: '/videos-feed', output: 'videos-feed/index.html', view: 'videos-feed' },
  { path: '/assignments', output: 'assignments/index.html', view: 'publication' },
  { path: '/contact', output: 'contact/index.html', view: 'contact' },
  { path: '/privacy', output: 'privacy/index.html', view: 'privacy' },
  { path: '/editorial-policy', output: 'editorial-policy/index.html', view: 'editorial-policy' },
  { path: '/melvin-jones-lions-academy-news', output: 'melvin-jones-lions-academy-news/index.html', view: 'keyword' },
  { path: '/school-journalism-kenya', output: 'school-journalism-kenya/index.html', view: 'keyword' },
  { path: '/student-news-nakuru', output: 'student-news-nakuru/index.html', view: 'keyword' },
];

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function prerender() {
  console.log('[prerender] Starting static HTML generation...');

  if (!existsSync(DIST)) {
    console.error('[prerender] dist folder not found. Run `npm run build` first.');
    process.exit(1);
  }

  // Fetch data at build time
  console.log('[prerender] Fetching published content from Supabase...');
  const [articles, settings, assignments, galleryCats, galleryShots, interviews, podcasts, videos] = await Promise.all([
    fetchPublishedArticles(),
    fetchSiteSettings(),
    fetchAssignments(),
    fetchGalleryCategories(),
    fetchGalleryShots(),
    fetchInterviews(),
    fetchPodcasts(),
    fetchVideos(),
  ]);

  // Build gallery groups from categories + shots
  const galleryGroups = (galleryCats || []).map((cat) => {
    const shots = (galleryShots || []).filter((s) => s.category_id === cat.id);
    return {
      id: cat.id,
      name: cat.name,
      coverUrl: cat.cover_url || (shots[0]?.url || ''),
      sortOrder: cat.sort_order,
      shots: shots.map((s) => ({
        id: s.id,
        url: s.url,
        caption: s.caption,
      })),
    };
  });

  const totalGalleryItems = (galleryShots || []).length;
  console.log(`[prerender] Content fetched: ${articles.length} articles, ${podcasts.length} podcasts, ${interviews.length} interviews, ${videos.length} videos, ${galleryCats.length} gallery categories (${totalGalleryItems} total gallery items), ${assignments.length} assignments`);

  const commonData = {
    articles,
    settings,
    assignments,
    gallery: galleryGroups,
    interviews,
    podcasts,
    media: videos,
  };

  // Render static routes
  let successCount = 0;
  for (const route of PUBLIC_ROUTES) {
    try {
      const html = await renderRoute(route.path, route.view, commonData);
      const outputPath = join(DIST, route.output);
      mkdirSync(resolve(outputPath, '..'), { recursive: true });
      writeFileSync(outputPath, html);
      console.log(`[prerender] ✓ Saved ${route.output} (${html.length} bytes)`);
      successCount++;
    } catch (error) {
      console.error(`[prerender] ✗ Failed ${route.path}:`, error.message);
    }
  }

  // Render article pages
  let articleCount = 0;
  const articlePaths = new Set();
  for (const article of articles) {
    try {
      const articlePath = articleUrlPath(article);
      const routePath = articlePath;
      const outputPath = articlePath.slice(1) + '/index.html';
      const slugCanonical = `${BASE_URL}${articlePath}`;
      const meta = {
        title: `${escapeHtml(article.title)} | The Pulse, Melvin Jones Press Club, Nakuru`,
        description: (article.body || '').slice(0, 160) || `Read ${escapeHtml(article.title)} on The Pulse, the student news publication of the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.`,
        canonical: slugCanonical,
        ogType: 'article',
        ogTitle: `${escapeHtml(article.title)} | The Pulse, Melvin Jones Press Club, Nakuru`,
        ogDescription: (article.body || '').slice(0, 160) || `Read ${escapeHtml(article.title)} on The Pulse, the student news publication of the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.`,
      };
      const html = await renderRoute(routePath, 'article', { ...commonData, article, meta, canonicalOverride: slugCanonical });
      const fullOutputPath = join(DIST, outputPath);
      mkdirSync(resolve(fullOutputPath, '..'), { recursive: true });
      writeFileSync(fullOutputPath, html);
      // Verify the written file exists at the exact path homepage links,
      // sitemap and canonical tag all use
      if (!existsSync(fullOutputPath)) {
        console.error(`[prerender] ✗ Article file not found after write: ${fullOutputPath}`);
        throw new Error(`Article output path missing: ${outputPath}`);
      }
      console.log(`[prerender] ✓ Saved ${outputPath} (${html.length} bytes)`);
      articleCount++;
      articlePaths.add(routePath);

      // ALSO write a UUID-style URL for backward compatibility and direct visits.
      // This page has the same content but canonical points to the slug URL
      // so search engines index only the slug URL.
      const uuidOutputPath = `news/${article.id}/index.html`;
      const uuidMeta = {
        ...meta,
        canonical: slugCanonical,
      };
      const uuidHtml = await renderRoute(routePath, 'article', { ...commonData, article, meta: uuidMeta, canonicalOverride: slugCanonical });
      const uuidFullPath = join(DIST, uuidOutputPath);
      mkdirSync(resolve(uuidFullPath, '..'), { recursive: true });
      writeFileSync(uuidFullPath, uuidHtml);
      if (!existsSync(uuidFullPath)) {
        console.error(`[prerender] ✗ UUID article file not found after write: ${uuidFullPath}`);
        throw new Error(`UUID article output path missing: ${uuidOutputPath}`);
      }
      console.log(`[prerender] ✓ Saved ${uuidOutputPath} (${uuidHtml.length} bytes) [UUID alias]`);
      articlePaths.add(`/news/${article.id}`);
    } catch (error) {
      console.error(`[prerender] ✗ Unexpected error rendering article ${article.title}:`, error.message);
      process.exit(1);
    }
  }

  // REQUIRE_CONTENT: fail if any fetched article failed to render
  if (REQUIRE_CONTENT) {
    if (articles.length > 0 && articleCount === 0) {
      console.error('[prerender] REQUIRE_CONTENT=true but 0 articles rendered — failing build.');
      process.exit(1);
    }
    if (articleCount < articles.length) {
      console.error(`[prerender] REQUIRE_CONTENT=true but only ${articleCount}/${articles.length} articles rendered — failing build.`);
      process.exit(1);
    }
  }

  // REQUIRE_CONTENT: final verification — every generated article file exists
  // at the path homepage links, sitemap and canonical tag all use
  if (REQUIRE_CONTENT) {
    const missingArticles = [];
    for (const articlePath of articlePaths) {
      const expectedFile = join(DIST, articlePath.slice(1), 'index.html');
      if (!existsSync(expectedFile)) {
        missingArticles.push(articlePath);
      }
    }
    if (missingArticles.length > 0) {
      console.error(`[prerender] REQUIRE_CONTENT=true but these article files are missing: ${missingArticles.join(', ')}`);
      process.exit(1);
    }
  }

  console.log(`\n[prerender] Complete: ${successCount}/${PUBLIC_ROUTES.length} static routes, ${articleCount} articles rendered.`);
  if (REQUIRE_CONTENT && successCount < PUBLIC_ROUTES.length) {
    console.error('[prerender] REQUIRE_CONTENT=true but not all routes rendered successfully — failing build.');
    process.exit(1);
  }
}

function updateVercelRewrites(staticRoutes, articles) {
  // REMOVED: Vercel reads vercel.json before building, so we no longer
  // rewrite it during the build. Static rewrites are committed to vercel.json
  // and a wildcard /news/:path* rewrite handles all article pages.
  console.log('[prerender] Skipping vercel.json rewrite (static rewrites committed to vercel.json)');
}

prerender().catch((err) => {
  console.error('[prerender] Fatal error:', err);
  process.exit(1);
});
