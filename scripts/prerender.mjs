/* =============================================================================
   scripts/prerender.mjs — STATIC HTML GENERATION FOR SEO
   -----------------------------------------------------------------------------
   Uses Playwright to render each public route and save as static HTML files.
   Runs after `vite build` to generate SEO-friendly pages that work without JS.
   ========================================================================== */

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');

/** Public routes to prerender. Each gets its own HTML file. */
const PUBLIC_ROUTES = [
  { path: '/', output: 'index.html' },
  { path: '/about', output: 'about/index.html' },
  { path: '/credits', output: 'credits/index.html' },
  { path: '/gallery', output: 'gallery/index.html' },
  { path: '/interviews', output: 'interviews/index.html' },
  { path: '/podcasts', output: 'podcasts/index.html' },
  { path: '/videos', output: 'videos/index.html' },
  { path: '/videos-feed', output: 'videos-feed/index.html' },
  { path: '/assignments', output: 'assignments/index.html' },
  { path: '/contact', output: 'contact/index.html' },
  { path: '/privacy', output: 'privacy/index.html' },
  { path: '/editorial-policy', output: 'editorial-policy/index.html' },
];

/** Private routes that should NOT be prerendered (blocked by robots.txt + noindex). */
const PRIVATE_ROUTES = [
  '/login',
  '/signup',
  '/account',
  '/owner-workspace',
  '/settings',
  '/admin',
];

/** Simple static file server for the dist folder during prerendering. */
function createStaticServer(port) {
  return new Promise((resolveServer) => {
    const server = createServer((req, res) => {
      let filePath = join(DIST, req.url === '/' ? 'index.html' : req.url);
      const ext = extname(filePath).toLowerCase();

      const mimeTypes = {
        '.html': 'text/html',
        '.js': 'application/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
        '.webmanifest': 'application/manifest+json',
        '.woff': 'font/woff',
        '.woff2': 'font/woff2',
        '.ttf': 'font/ttf',
        '.eot': 'application/vnd.ms-fontobject',
      };

      if (!existsSync(filePath) || !mimeTypes[ext]) {
        filePath = join(DIST, 'index.html');
      }

      const content = readFileSync(filePath);
      res.writeHead(200, { 'Content-Type': mimeTypes[extname(filePath)] || 'text/html' });
      res.end(content);
    });

    server.listen(port, () => {
      console.log(`[prerender] Static server running on http://localhost:${port}`);
      resolveServer(server);
    });
  });
}

/** Wait for the app to hydrate and render content for a specific route. */
async function waitForContent(page, routePath) {
  await page.waitForLoadState('networkidle');

  const routeSelectors = {
    '/': ['#publication-view:not(.hidden) .article-card', '#publication-view:not(.hidden) #today-heading'],
    '/about': ['#about-view:not(.hidden) .about-hero', '#about-view:not(.hidden) .about-mission'],
    '/credits': ['#credits-view:not(.hidden) .about-roster', '#credits-view:not(.hidden) .about-hero__title'],
    '/gallery': ['#gallery-view:not(.hidden) .gallery-grid', '#gallery-view:not(.hidden) .gallery-category'],
    '/interviews': ['#interviews-view:not(.hidden) .media-archive', '#interviews-view:not(.hidden) .media-card'],
    '/videos': ['#videos-view:not(.hidden) .media-hub', '#videos-view:not(.hidden) .hub-card'],
    '/videos-feed': ['#videos-feed-view:not(.hidden) .media-archive', '#videos-feed-view:not(.hidden) .media-card'],
    '/podcasts': ['#podcasts-view:not(.hidden) #podcast-feed', '#podcasts-view:not(.hidden) .podcast-card'],
    '/contact': ['#contact-view:not(.hidden) h1'],
    '/privacy': ['#privacy-view:not(.hidden) article'],
    '/editorial-policy': ['#editorial-policy-view:not(.hidden) article'],
    '/assignments': ['#publication-view:not(.hidden) #assignments-heading', '#publication-view:not(.hidden) .assignments-board'],
  };

  const viewIds = {
    '/': '#publication-view',
    '/about': '#about-view',
    '/credits': '#credits-view',
    '/gallery': '#gallery-view',
    '/interviews': '#interviews-view',
    '/videos': '#videos-view',
    '/videos-feed': '#videos-feed-view',
    '/podcasts': '#podcasts-view',
    '/contact': '#contact-view',
    '/privacy': '#privacy-view',
    '/editorial-policy': '#editorial-policy-view',
    '/assignments': '#publication-view',
  };

  const targetViewId = viewIds[routePath] || '#publication-view';

  // First, wait for the target view to be visible (not hidden)
  try {
    await page.waitForFunction(
      (selector) => {
        const el = document.querySelector(selector);
        return el && !el.classList.contains('hidden');
      },
      targetViewId,
      { timeout: 10000 }
    );
    console.log(`[prerender]   Target view visible: ${targetViewId}`);
  } catch {
    console.warn(`[prerender]   Target view not visible within timeout: ${targetViewId}`);
  }

  // Then wait for content within that view
  const selectors = routeSelectors[routePath] || routeSelectors['/'];
  for (const selector of selectors) {
    try {
      await page.waitForSelector(selector, { timeout: 5000 });
      console.log(`[prerender]   Content detected: ${selector}`);
      return;
    } catch {
      // Continue to next selector
    }
  }

  console.warn(`[prerender]   No content selector matched for ${routePath}, proceeding anyway`);
  await page.waitForTimeout(2000);
}

/** Prerender a single route. */
async function prerenderRoute(page, baseUrl, route) {
  const url = `${baseUrl}${route.path}`;
  console.log(`[prerender] Rendering ${url}...`);

  try {
    // Capture console messages
    page.on('console', msg => {
      if (msg.type() === 'error' || msg.text().includes('[app]') || msg.text().includes('[prerender]')) {
        console.log(`[prerender:browser] ${msg.type()}: ${msg.text()}`);
      }
    });

    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });

    // Debug: check what view is visible
    const viewStates = await page.evaluate(() => {
      const views = document.querySelectorAll('[data-reader-view]');
      const result = {};
      views.forEach(v => {
        result[v.id] = {
          hidden: v.classList.contains('hidden'),
          display: v.style.display,
          visibility: getComputedStyle(v).visibility,
        };
      });
      return result;
    });
    console.log(`[prerender] View states:`, JSON.stringify(viewStates, null, 2));

    // Debug: check readerView variable
    const readerView = await page.evaluate(() => window.readerView);
    console.log(`[prerender] readerView variable:`, readerView);

    // Debug: check pathname and pathToView
    const pathInfo = await page.evaluate(() => ({
      pathname: window.location.pathname,
      hash: window.location.hash,
    }));
    console.log(`[prerender] Path info:`, pathInfo);

    await waitForContent(page, route.path);

    const html = await page.content();

    const outputPath = join(DIST, route.output);
    mkdirSync(resolve(outputPath, '..'), { recursive: true });
    writeFileSync(outputPath, html);

    console.log(`[prerender] ✓ Saved ${route.output} (${html.length} bytes)`);
    return true;
  } catch (error) {
    console.error(`[prerender] ✗ Failed ${route.path}:`, error.message);
    return false;
  }
}

/** Update vercel.json to serve static HTML files for prerendered routes. */
function updateVercelRewrites() {
  const vercelPath = join(ROOT, 'vercel.json');
  const vercel = JSON.parse(readFileSync(vercelPath, 'utf8'));

  const staticRoutes = PUBLIC_ROUTES.map((r) => ({
    source: r.path === '/' ? '/' : r.path,
    destination: r.path === '/' ? '/index.html' : `/${r.output}`,
  }));

  const existingRewrites = vercel.rewrites || [];
  const existingSources = new Set(existingRewrites.map((r) => r.source));
  const newRewrites = staticRoutes.filter((r) => !existingSources.has(r.source));

  vercel.rewrites = [...existingRewrites, ...newRewrites];
  writeFileSync(vercelPath, JSON.stringify(vercel, null, 2));
  console.log(`[prerender] Updated vercel.json with ${newRewrites.length} new static rewrites`);
}

/** Add noindex meta to private routes in the main index.html. */
function addNoindexToPrivateRoutes() {
  const indexPath = join(DIST, 'index.html');
  let html = readFileSync(indexPath, 'utf8');

  const noindexTag = '<meta name="robots" content="noindex, nofollow" />';

  if (html.includes(noindexTag)) {
    console.log('[prerender] noindex tag already present');
    return;
  }

  const canonicalRegex = /(<link rel="canonical" href="https:\/\/thepulse\.us\.ci\/" \/>)/;
  const match = html.match(canonicalRegex);
  if (match) {
    html = html.replace(match[1], `${match[1]}\n    ${noindexTag}`);
    writeFileSync(indexPath, html);
    console.log('[prerender] Added noindex tag to index.html for private routes');
  }
}

/** Main prerendering function. */
async function prerender() {
  console.log('[prerender] Starting static HTML generation...');

  if (!existsSync(DIST)) {
    console.error('[prerender] dist folder not found. Run `npm run build` first.');
    process.exit(1);
  }

  const { default: playwright } = await import('playwright');
  const browser = await playwright.chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });

  const PORT = 4173;
  const server = await createStaticServer(PORT);
  const baseUrl = `http://localhost:${PORT}`;

  let successCount = 0;
  for (const route of PUBLIC_ROUTES) {
    const ok = await prerenderRoute(page, baseUrl, route);
    if (ok) successCount++;
  }

  await browser.close();
  server.close();

  updateVercelRewrites();
  addNoindexToPrivateRoutes();

  console.log(`\n[prerender] Complete: ${successCount}/${PUBLIC_ROUTES.length} routes rendered.`);
  console.log('[prerender] Each route now has its own static HTML file with full content.');
}

prerender().catch((err) => {
  console.error('[prerender] Fatal error:', err);
  process.exit(1);
});