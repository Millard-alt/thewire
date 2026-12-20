/* =============================================================================
   src/app.js — APPLICATION ENTRY POINT
   -----------------------------------------------------------------------------
   The orchestrator. Responsibilities, in boot order:

     1. Paint the stored/system theme before anything else (no flash).
     2. Wire global dialog behaviour (Escape, backdrop, focus trap).
     3. Load data from Supabase or the local demo store.
     4. Render the public publication and the masthead.
     5. Restore any existing auth session and swap the header control:
          signed out  -> a single "Login" button
          signed in   -> account chip + "Admin Panel" + "Sign out"
                      -> (and, for privileged users, the Newsroom Panel mounts)
     6. Keep the header in sync with the auth state on every change.

   Security posture
   ----------------
   The "Admin Panel" markup does not exist in index.html. It is generated at
   runtime by views/auth.js and only when `session.isAdmin` is true, which
   itself is derived from either the VITE_ADMIN_EMAILS allow-list or an Active
   row in the `staff` table. views/admin.js re-checks on every mount. The
   authoritative gate remains Supabase Row Level Security — this is defence in
   depth, not a replacement.
   ========================================================================== */

import { config, describeBackend } from './lib/config.js';
import { initAuth, onAuthChange, getSession } from './lib/auth.js';
import { linkSubscriptionToSession } from './lib/push.js';
import * as store from './lib/store.js';
import { initThemeControls, getActiveTheme, applyTheme } from './lib/theme.js';
import {
  applyCachedEdition,
  applyEdition,
  fetchPublishedEdition,
  cacheEdition
} from './lib/edition.js';
import { normaliseThemeId, sanitizeThemeOptions } from './lib/themes.js';
import {
  initDialogBehaviour,
  byId,
  isOpen,
  closeDialog,
  showToast,
  escapeHtml
} from './lib/dom.js';

import {
  renderMasthead,
  renderBreakingBanner,
  renderPublication,
  renderGalleryPage,
  renderInterviewsPage,
  renderPodcastsPage,
  renderVideosHub,
  renderVideosFeedPage,
  renderContactPage,
  renderPrivacyPage,
  renderEditorialPolicyPage,
  initPublicInteractions,
  openArticle,
  renderArticleView
} from './views/public.js';
import { SITE_NAME } from './lib/site-name.js';

import { initAuthModal, renderAuthSlot } from './views/auth.js';
import { openAdmin, closeAdmin, isAdminOpen } from './views/admin.js';
import { initAlerts } from './views/alerts.js';
import { renderCredits, primePortraits, renderAbout } from './lib/credits.js';
import {
  openPortraitEditor,
  portraitRequirementMet,
  portraitRequirementSatisfiable
} from './lib/portrait.js';
import { slugify, articleId8, articleUrlPath, articleIdFromPathSegment, articleUrl } from './lib/article-url.js';

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

/* These renderers paint their own host nodes and return nothing. Assigning
   their (undefined) return value back into the DOM used to wipe the markup and
   print the literal text "undefined" on the page, which also left the front page
   with zero articles. Just call them. */
function renderPublicView() {
  renderPublication();
}

/** Repaint the masthead + breaking ticker from stored branding. */
function renderChrome() {
  renderMasthead();
  renderBreakingBanner();
  const year = byId('footer-year');
  if (year) year.textContent = String(new Date().getFullYear());
}

/* -------------------------------------------------------------------------- */
/* Reader view switching (Publication <-> Credits <-> Gallery)                 */
/* -------------------------------------------------------------------------- */

/** The reader-facing section currently on screen. */
let readerView = 'publication';

/**
 * The reader pages, in the order the router recognises them.
 *
 * `about` and `podcasts` join the list because a reader view is anything with
 * `data-reader-view` in index.html -- the switcher below selects on that
 * attribute rather than on a list of ids, so a new view needs an entry HERE and
 * a section THERE and nothing else. The three lists this project used to keep by
 * hand (READER_VIEWS, the ids in showReaderView, and the body.admin-active rule)
 * had already drifted once and cost a reader-view/admin overlap bug; the attribute
 * removed two of them.
 */
const READER_VIEWS = [
  'publication',
  'credits',
  'gallery',
  'interviews',
  'about',
  'podcasts',
  'article',
  'keyword',
  // The Media & Video hub, and the videos archive it links to. Both are
  // READER_VIEWS so the delegated [data-nav] handler claims them; a view missing
  // from this list renders but is not navigable, which is the failure mode
  // READER_VIEWS exists to prevent.
  'videos',
  'videos-feed',
  // Policy pages
  'contact',
  'privacy',
  'editorial-policy'
];

/**
 * Route-specific document titles.
 *
 * A tab that says "Podcasts" while the browser tab says "The Pulse" is a small
 * thing that costs the reader their place when they have six tabs open, and on
 * mobile it is the entire title. Keyed by view id, resolved by the same list the
 * switcher uses so a new view cannot ship without one.
 */
const VIEW_TITLES = {
  publication: SITE_NAME + ' | Melvin Jones Press Club, Nakuru',
  credits: 'Credits | ' + SITE_NAME,
  gallery: 'Photo Gallery | ' + SITE_NAME,
  interviews: 'Interviews | ' + SITE_NAME,
  about: 'About Us | ' + SITE_NAME,
  podcasts: 'Podcasts | ' + SITE_NAME,
  videos: 'Media & Video | ' + SITE_NAME,
  'videos-feed': 'Videos | ' + SITE_NAME,
  contact: 'Contact | ' + SITE_NAME,
  privacy: 'Privacy Policy | ' + SITE_NAME,
  'editorial-policy': 'Editorial Policy | ' + SITE_NAME,
  keyword: 'Dispatches | ' + SITE_NAME
};

/**
 * Per-view SEO metadata.
 * Each view gets unique title, description, canonical URL, and Open Graph tags.
 * Keyed by view id (matching READER_VIEWS).
 */
const VIEW_META = {
  publication: {
    title: SITE_NAME + ' | Melvin Jones Press Club, Nakuru',
    description: SITE_NAME + ' is the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya — reporting verified news, interviews and podcasts from the Melvin Jones Press Club.',
    canonical: 'https://thepulse.us.ci/',
    ogTitle: SITE_NAME + ' | Melvin Jones Press Club, Nakuru',
    ogDescription: 'The student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya — verified news, interviews and podcasts.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  about: {
    title: 'About Us | ' + SITE_NAME,
    description: 'Learn about ' + SITE_NAME + ', the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya. Our mission, editorial standards, and the team behind the stories. If we make a mistake, we correct it as quickly as we can, and always within one week of being told. Report an error by emailing melvinjonespressclub@gmail.com.',
    canonical: 'https://thepulse.us.ci/about',
    ogTitle: 'About Us | ' + SITE_NAME,
    ogDescription: SITE_NAME + ' is the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  credits: {
    title: 'Credits | ' + SITE_NAME,
    description: 'Meet the team behind ' + SITE_NAME + ' — the writers, editors, photographers, and designers of the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/credits',
    ogTitle: 'Credits | ' + SITE_NAME,
    ogDescription: 'The writers, editors, photographers, and designers behind ' + SITE_NAME + ', the Melvin Jones Press Club publication.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  gallery: {
    title: 'Photo Gallery | ' + SITE_NAME,
    description: 'Browse the photo gallery of ' + SITE_NAME + ' — curated photographs from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/gallery',
    ogTitle: 'Photo Gallery | ' + SITE_NAME,
    ogDescription: 'Curated photographs from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  interviews: {
    title: 'Interviews | ' + SITE_NAME,
    description: 'Watch exclusive interviews from ' + SITE_NAME + ' — the Melvin Jones Lions Academy Press Club in Nakuru, Kenya sits down with commissioners, archivists, and organisers.',
    canonical: 'https://thepulse.us.ci/interviews',
    ogTitle: 'Interviews | ' + SITE_NAME,
    ogDescription: 'Exclusive sit-down conversations with the people shaping Nakuru, from the Melvin Jones Press Club.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  podcasts: {
    title: 'Podcasts | ' + SITE_NAME,
    description: 'Listen to ' + SITE_NAME + ' podcasts — audio stories, interviews, and reports from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/podcasts',
    ogTitle: 'Podcasts | ' + SITE_NAME,
    ogDescription: 'Audio stories and interviews from the Melvin Jones Press Club, Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  videos: {
    title: 'Media & Video | ' + SITE_NAME,
    description: 'Watch videos from ' + SITE_NAME + ' — event highlights, match coverage, and press club video reports from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/videos',
    ogTitle: 'Media & Video | ' + SITE_NAME,
    ogDescription: 'School event highlights, campus vlogs, match coverage, and press club video reports from Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  'videos-feed': {
    title: 'Videos | ' + SITE_NAME,
    description: 'Browse all published videos from ' + SITE_NAME + ' — match coverage, event highlights, and press club video reports from Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/videos-feed',
    ogTitle: 'Videos | ' + SITE_NAME,
    ogDescription: 'All published videos from the Melvin Jones Press Club, Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  contact: {
    title: 'Contact | ' + SITE_NAME,
    description: 'Get in touch with ' + SITE_NAME + ' — the student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya. Email, address, and feedback.',
    canonical: 'https://thepulse.us.ci/contact',
    ogTitle: 'Contact | ' + SITE_NAME,
    ogDescription: 'Contact ' + SITE_NAME + ' — the Melvin Jones Press Club student publication in Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  privacy: {
    title: 'Privacy Policy | ' + SITE_NAME,
    description: SITE_NAME + ' privacy policy — how we collect, use, and protect your data. The student news publication of the Melvin Jones Lions Academy Press Club, Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/privacy',
    ogTitle: 'Privacy Policy | ' + SITE_NAME,
    ogDescription: 'Privacy policy for ' + SITE_NAME + ', the Melvin Jones Press Club publication.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  'editorial-policy': {
    title: 'Editorial Policy | ' + SITE_NAME,
    description: SITE_NAME + ' editorial policy — our standards for accuracy, fairness, attribution, privacy, and conflicts of interest. If we make a mistake, we correct it as quickly as we can, and always within one week of being told. Report an error by emailing melvinjonespressclub@gmail.com. The Melvin Jones Press Club, Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/editorial-policy',
    ogTitle: 'Editorial Policy | The Pulse',
    ogDescription: 'Editorial standards and policies for The Pulse, the Melvin Jones Press Club publication.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  keyword: {
    title: 'Dispatches | ' + SITE_NAME,
    description: SITE_NAME + ' — verified student journalism from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/',
    ogTitle: 'Dispatches | ' + SITE_NAME,
    ogDescription: SITE_NAME + ' — verified student journalism from Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  }
};

/**
 * Update the document head with view-specific SEO metadata.
 * Updates title, meta description, canonical, Open Graph, and Twitter Card tags.
 * @param {string} view
 */
function updatePageMeta(view) {
  const meta = VIEW_META[view] || VIEW_META.publication;
  const path = viewToPath(view);
  const canonicalUrl = meta.canonical || `https://thepulse.us.ci${path}`;

  // Update title
  document.title = meta.title;

  // Update meta description
  let descTag = document.querySelector('meta[name="description"]');
  if (descTag) descTag.setAttribute('content', meta.description);

  // Update canonical
  let canonicalTag = document.querySelector('link[rel="canonical"]');
  if (canonicalTag) canonicalTag.setAttribute('href', canonicalUrl);

  // Update Open Graph tags
  let ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle) ogTitle.setAttribute('content', meta.ogTitle);

  let ogDesc = document.querySelector('meta[property="og:description"]');
  if (ogDesc) ogDesc.setAttribute('content', meta.ogDescription);

  let ogUrl = document.querySelector('meta[property="og:url"]');
  if (ogUrl) ogUrl.setAttribute('content', canonicalUrl);

  let ogType = document.querySelector('meta[property="og:type"]');
  if (ogType) ogType.setAttribute('content', meta.ogType);

  let ogImage = document.querySelector('meta[property="og:image"]');
  if (ogImage) ogImage.setAttribute('content', meta.ogImage);

  // Update Twitter Card tags
  let twitterTitle = document.querySelector('meta[name="twitter:title"]');
  if (twitterTitle) twitterTitle.setAttribute('content', meta.ogTitle);

  let twitterDesc = document.querySelector('meta[name="twitter:description"]');
  if (twitterDesc) twitterDesc.setAttribute('content', meta.ogDescription);

  let twitterImage = document.querySelector('meta[name="twitter:image"]');
  if (twitterImage) twitterImage.setAttribute('content', meta.ogImage);

  // Update JSON-LD structured data for the current page
  updateJsonLd(view, canonicalUrl, meta);
}

/**
 * Update the JSON-LD structured data for the current view.
 * @param {string} view
 * @param {string} canonicalUrl
 * @param {object} meta
 */
function updateJsonLd(view, canonicalUrl, meta) {
  let script = document.querySelector('script[type="application/ld+json"]');
  if (!script) return;

  let jsonLd;
  if (view === 'publication') {
    jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'NewsMediaOrganization',
      name: 'The Pulse',
      alternateName: 'The Pulse Melvin Jones Press Club',
      url: 'https://thepulse.us.ci/',
      logo: 'https://thepulse.us.ci/og-image.png',
      description: meta.description,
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
      publishingPrinciples: 'https://thepulse.us.ci/about#editorial-standards'
    };
  } else {
    jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: meta.ogTitle,
      description: meta.ogDescription,
      url: canonicalUrl,
      isPartOf: {
        '@type': 'WebSite',
        name: 'The Pulse',
        url: 'https://thepulse.us.ci/'
      }
    };
  }

  script.textContent = JSON.stringify(jsonLd, null, 2);
}

/**
 * Update page metadata for an article view (NewsArticle schema).
 * @param {object} article
 */
function updateArticleMeta(article) {
  const articleUrl = articleUrl(article);
  const articleTitle = `${escapeHtml(article.title)} | The Pulse`;
  const articleDescription = escapeHtml((article.body || '').slice(0, 160)) || `Read ${escapeHtml(article.title)} on The Pulse, the student news publication of the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.`;
  const articleImage = article.image ? `https://thepulse.us.ci${article.image.startsWith('/') ? '' : '/'}${article.image}` : 'https://thepulse.us.ci/og-image.png';
  const datePublished = article.published_at || article.date;
  const dateModified = article.updated_at || article.published_at || article.date;

  // Update title
  document.title = articleTitle;

  // Update meta description
  let descTag = document.querySelector('meta[name="description"]');
  if (descTag) descTag.setAttribute('content', articleDescription);

  // Update canonical
  let canonicalTag = document.querySelector('link[rel="canonical"]');
  if (canonicalTag) canonicalTag.setAttribute('href', articleUrl);

  // Update Open Graph tags
  let ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle) ogTitle.setAttribute('content', articleTitle);

  let ogDesc = document.querySelector('meta[property="og:description"]');
  if (ogDesc) ogDesc.setAttribute('content', articleDescription);

  let ogUrl = document.querySelector('meta[property="og:url"]');
  if (ogUrl) ogUrl.setAttribute('content', articleUrl);

  let ogType = document.querySelector('meta[property="og:type"]');
  if (ogType) ogType.setAttribute('content', 'article');

  let ogImage = document.querySelector('meta[property="og:image"]');
  if (ogImage) ogImage.setAttribute('content', articleImage);

  // Update Twitter Card tags
  let twitterTitle = document.querySelector('meta[name="twitter:title"]');
  if (twitterTitle) twitterTitle.setAttribute('content', articleTitle);

  let twitterDesc = document.querySelector('meta[name="twitter:description"]');
  if (twitterDesc) twitterDesc.setAttribute('content', articleDescription);

  let twitterImage = document.querySelector('meta[name="twitter:image"]');
  if (twitterImage) twitterImage.setAttribute('content', articleImage);

  // Update JSON-LD for NewsArticle
  let script = document.querySelector('script[type="application/ld+json"]');
  if (script) {
    const authorName = article.author || 'The Pulse Staff';
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'NewsArticle',
      headline: article.title,
      description: articleDescription,
      url: articleUrl,
      image: articleImage,
      datePublished: datePublished ? new Date(datePublished).toISOString() : new Date().toISOString(),
      dateModified: dateModified ? new Date(dateModified).toISOString() : new Date().toISOString(),
      author: {
        '@type': 'Person',
        name: authorName
      },
      publisher: {
        '@type': 'NewsMediaOrganization',
        name: 'The Pulse',
        logo: {
          '@type': 'ImageObject',
          url: 'https://thepulse.us.ci/og-image.png'
        }
      },
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': articleUrl
      }
    };
    script.textContent = JSON.stringify(jsonLd, null, 2);
  }
}

/**
 * CLEAN PATHS, and the one place they are spelled out.
 *
 * WHY THIS EXISTS
 * ---------------
 * Every reader view used to live behind a fragment: `/#about`, `/#podcasts`. A
 * fragment is never sent to the server, so Google fetched `/`, rendered the front
 * page, and treated every other view as a client-side state of that same URL. A
 * publication with six pages had exactly one indexable address, and a sitemap
 * could not honestly have listed any of the other five.
 *
 * So each view now also answers to a real path. Two lists have to agree -- this
 * one and `vercel.json`'s rewrites, which is what makes the path actually resolve
 * rather than 404 on a refresh -- and `tests/features.mjs` asserts the two match,
 * because a sitemap that lists URLs which 404 is worse than no sitemap at all: it
 * gets the domain flagged in Search Console.
 *
 * `/assignments` is here because the Assignment Board is a destination people are
 * told to link to, but it is a SECTION of the front page rather than a view that
 * owns the screen. It routes to `publication` and scrolls to the board, which is
 * why it is resolved separately below rather than added to `READER_VIEWS`.
 *
 * @type {Readonly<Record<string, string>>}
 */
const ASSIGNMENTS_PATH = '/assignments';

const PATH_ROUTES = {
  '/': 'publication',
  '/index.html': 'publication',
  '/about': 'about',
  '/credits': 'credits',
  '/gallery': 'gallery',
  '/interviews': 'interviews',
  '/podcasts': 'podcasts',
  // The Media & Video hub and the videos archive it links to.
  '/videos': 'videos',
  '/videos-feed': 'videos-feed',
  // Policy pages
  '/contact': 'contact',
  '/privacy': 'privacy',
  '/editorial-policy': 'editorial-policy',
  // Keyword landing pages — prerendered static HTML, shown in place (no wipe)
  '/melvin-jones-lions-academy-news': 'keyword',
  '/school-journalism-kenya': 'keyword',
  '/student-news-nakuru': 'keyword',
  // Resolves to the publication; the caller scrolls to the board afterwards.
  [ASSIGNMENTS_PATH]: 'publication'
};

/**
 * Check if a pathname is an article route (/news/:slug).
 * @param {string} pathname
 * @returns {string|null} the article slug/id if it matches, null otherwise
 */
function parseArticlePath(pathname) {
  const clean = String(pathname || '').trim().toLowerCase().replace(/\/+$/, '');
  const match = clean.match(/^\/news\/(.+)$/);
  return match ? match[1] : null;
}

/**
 * Fold a pathname onto a view id, or '' when it is not one of ours.
 *
 * Case-insensitive and tolerant of a trailing slash, because a link pasted from
 * somewhere else may carry either and a reader who reaches the front page instead
 * of the page they asked for has no way to tell that is what happened.
 *
 * @param {string} pathname
 * @returns {string} a `READER_VIEWS` member, 'article', or ''
 */
function pathToView(pathname) {
  const clean = String(pathname || '').trim().toLowerCase().replace(/\/+$/, '');
  const key = clean === '' ? '/' : clean;

  // Check for article routes first
  const articleSlug = parseArticlePath(pathname);
  if (articleSlug) return 'article';

  return PATH_ROUTES[key] || '';
}

/**
 * The address a view should be written to as the reader moves around.
 *
 * A view with a clean path is written as the clean path, NOT as a hash, so the
 * URL in the address bar is the one Google indexed and the one a reader can copy
 * into a message. `publication` goes back to `/` so the front page never
 * accumulates `/publication` URLs that nothing links to.
 *
 * @param {string} view
 * @returns {string}
 */
function viewToPath(view) {
  const match = Object.keys(PATH_ROUTES).find((path) => PATH_ROUTES[path] === view);
  return match || '/';
}

/**
 * Show exactly one reader view. The Owner workspace is untouched by this, so a
 * reader deep-link never has to reload to reach the credits or the gallery.
 *
 * `gallery` is a third view, not a section anchor: it has its own #gallery-view
 * mount, so it must be toggled the same way as the other two. It was previously
 * dispatched as a `wire:navigate` event with nothing listening for it, which
 * left the gallery door as a dead button.
 *
 * @param {'publication'|'credits'|'gallery'|'interviews'|'about'|'podcasts'} name
 */
function showReaderView(name) {
  const target = READER_VIEWS.includes(name) ? name : 'publication';
  readerView = target;

  // Selected by attribute, not by a list of ids. See the note in index.html: the
  // id list drifted once already and cost a reader-view/admin overlap bug, so
  // adding a reader view must not require remembering this function.
  const views = document.querySelectorAll('[data-reader-view]');
  views.forEach((view) => {
    const isTarget = view.id === `${target}-view`;
    // `.hidden` alone is not enough on its own. The admin-mode stylesheet can
    // leave `visibility` behind on a view, and a stale inline `display` from a
    // previous mount outranks the class, so clear the inline value explicitly.
    view.classList.toggle('hidden', !isTarget);
    if (isTarget) view.style.removeProperty('display');
  });

  const hero = byId('edition-hero');
  if (hero) hero.classList.toggle('hidden', target !== 'publication');
  const credits = byId('credits-view');
  const gallery = byId('gallery-view');

  // Paint the credits roster on first reveal only: it costs a round-trip, and
  // the publication is what most visitors want first.
  if (target === 'credits') {
    renderCredits(credits);
    if (credits && !credits.dataset.painted) credits.dataset.painted = '1';
  }

  // The gallery is built from the Owner's categories, which the Owner can change
  // at any time, so it is repainted on every reveal rather than once.
  if (target === 'gallery') renderGalleryPage();

  // Same reasoning as the gallery: the Owner can publish or pull an interview at
  // any time, so the feed is rebuilt on every reveal. Painting once would leave
  // a reader on a stale page after an approval.
  if (target === 'interviews') renderInterviewsPage();

  // About Us reads the credits roster too, so it has the same staleness: a
  // promotion or a departure must not need a reload to appear.
  if (target === 'about') renderAbout(byId('about-view'));

  // And the podcast feed, for the same reason: an approval lands the moment the
  // Owner presses the button.
  if (target === 'podcasts') renderPodcastsPage();

  // The Media & Video hub and the videos archive. Both are cheap -- they filter
  // rows hydrate() has already loaded -- but the videos archive still re-renders
  // on reveal so an approval made in the panel appears without a reload.
  if (target === 'videos') renderVideosHub();
  if (target === 'videos-feed') renderVideosFeedPage();

  // Static policy pages — render on every reveal for consistency
  if (target === 'contact') renderContactPage();
  if (target === 'privacy') renderPrivacyPage();
  if (target === 'editorial-policy') renderEditorialPolicyPage();

  // The browser tab follows the route, so six open tabs are six distinguishable
  // tabs. Falls back to the publication title rather than to undefined.
  document.title = VIEW_TITLES[target] || VIEW_TITLES.publication;

  // Update page-specific SEO metadata (title, description, canonical, OG, JSON-LD)
  updatePageMeta(target);

  // Keep the header nav's pressed state honest.
  document
    .querySelectorAll('[data-nav]')
    .forEach((link) =>
      link.setAttribute(
        'aria-current',
        link.dataset.nav === target ? 'page' : 'false'
      )
    );

  if (target === 'publication') renderPublicView();
}


/** Full public repaint. */
function renderPublic() {
  renderChrome();
  renderPublicView();
}

/**
 * Wire the header's reader links. Delegated on the document because the masthead
 * is re-rendered, so per-element listeners would be lost on every repaint.
 */
function initReaderNavigation() {
  if (document.body.dataset.readerNavBound) return;
  document.body.dataset.readerNavBound = '1';

  document.addEventListener('click', (event) => {
    const link = event.target.closest('[data-nav]');
    if (!link) return;

    // Only the reader views are handled here. data-nav is also used by the
    // workspace for in-panel jumps, so guard on the known set.
    const target = link.dataset.nav;
    if (!READER_VIEWS.includes(target)) return;

    event.preventDefault();

    // Leaving the workspace first: the Owner panel owns the whole screen, and
    // readers should land on the page they asked for.
    if (isAdminOpen()) closeAdmin();

    showReaderView(target);
    byId('main-content')?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  /**
   * Section links (Latest, Today's Pick, Weekly, Gallery, Assignments, Masthead).
   *
   * These are plain `href="#id"` anchors and rely on the browser's native
   * fragment scrolling. That silently does nothing whenever the element they
   * point at is not visible: on the credits page the whole publication view is
   * `hidden`, and the Owner workspace is a fixed overlay that covers the page.
   * So we have to reveal the right view first, then scroll ourselves.
   */
  document.addEventListener('click', (event) => {
    const link = event.target.closest('a.nav-link[href^="#"]');
    if (!link) return;

    const id = link.getAttribute('href').slice(1);
    if (!id) return;

    event.preventDefault();

    // The Owner panel owns the screen; dismiss it so the anchor is reachable.
    if (isAdminOpen()) closeAdmin();

    // Any section anchor belongs to the publication, so leave the credits page.
    if (readerView !== 'publication') showReaderView('publication');

    // The publication may still be painting, so retry on the next frame rather
    // than measuring an element that does not exist yet.
    const scrollToSection = (attempt = 0) => {
      const target = document.getElementById(id);
      if (!target) {
        if (attempt < 10) requestAnimationFrame(() => scrollToSection(attempt + 1));
        return;
      }
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });

      // A sticky header would otherwise cover the heading we just scrolled to.
      const sticky = document.querySelector('nav.sticky');
      if (sticky) {
        const offset = sticky.getBoundingClientRect().height + 8;
        const top = target.getBoundingClientRect().top + window.scrollY - offset;
        window.scrollTo({ top, behavior: 'smooth' });
      }
    };

    scrollToSection();

    // Keep the address bar honest so the link can be shared/refreshed.
    if (window.location.hash !== `#${id}`) {
      history.replaceState(null, '', `#${id}`);
    }
  });

  // Public views ask the shell to change page without knowing how the router
  // works (src/views/public.js owns the gallery door, not the routing).
  document.addEventListener('wire:navigate', (event) => {
    const target = event.detail;
    if (!READER_VIEWS.includes(target)) return;

    if (isAdminOpen()) closeAdmin();

    showReaderView(target);
    byId('main-content')?.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });

    // The CLEAN PATH, not `#${target}`. See `viewToPath()`: the address in the
    // bar is the one Google indexed and the one a reader copies into a message.
    // A hash would work in the browser and be invisible to a crawler.
    const path = viewToPath(target);
    if (window.location.pathname !== path) {
      history.replaceState(null, '', path);
    }
  });

  // Handle article opened via modal: update URL and SEO metadata
  document.addEventListener('wire:article-open', (event) => {
    const article = event.detail;
    if (!article) return;
    const articleUrl = articleUrlPath(article);
    if (window.location.pathname !== articleUrl) {
      history.replaceState(null, '', articleUrl);
    }
    updateArticleMeta(article);
  });

  // Handle article routes: if the pathname is /news/:slug, open that article
  const articleSegment = parseArticlePath(window.location.pathname);
  if (articleSegment && !window.location.hash) {
    // Defer until the store is hydrated
    const tryOpenArticle = () => {
      try {
        // Try to resolve the article: accept slug-id8 format or full UUID
        const articleId = articleIdFromPathSegment(articleSegment);
        let article = null;
        if (articleId) {
          // First try exact match on full UUID
          article = store.getArticle(articleId) || store.getState().articles.find(a => a.id === articleId);
          // If id8 prefix, match against article.id.startsWith(id8)
          if (!article && articleId.length === 8) {
            article = store.getState().articles.find(a => a.id.startsWith(articleId));
          }
        }
        if (article) {
          // Direct URL visit: show the article as the main view, not a modal
          // over the homepage. No wipe, no flicker — the article-view section
          // in index.html is un-hidden and populated in place.
          showReaderView('article');
          renderArticleView(article);
          // Update URL to clean slug-id8 path
          const cleanUrl = articleUrlPath(article);
          if (window.location.pathname !== cleanUrl) {
            history.replaceState(null, '', cleanUrl);
          }
          updateArticleMeta(article);
        } else {
          // Article not loaded yet, retry after a short delay
          setTimeout(tryOpenArticle, 100);
        }
      } catch (err) {
        console.error('[app] Failed to open article from URL:', err.message);
        // Don't crash startup - stay on current view, show article-not-found state
      }
    };
    tryOpenArticle();
  }

  // When article modal closes, restore the previous page's metadata
  const articleModal = byId('article-modal');
  if (articleModal) {
    articleModal.addEventListener('close', () => {
      // Restore metadata for the current reader view
      if (readerView && readerView !== 'article') {
        updatePageMeta(readerView);
      } else {
        updatePageMeta('publication');
      }
      // Restore URL to the current view's path
      const path = viewToPath(readerView || 'publication');
      if (window.location.pathname !== path) {
        history.replaceState(null, '', path);
      }
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Auth-driven navigation                                                      */
/* -------------------------------------------------------------------------- */

/**
 * React to an auth state change.
 *
 * - Always repaints the header control.
 * - Closes the Newsroom Panel if the session was revoked underneath us, so a
 *   sign-out in another tab can never leave admin UI on screen.
 */
function handleSessionChange(session) {
  renderAuthSlot(session, {
    onOpenAdmin: () => {
      // Writers must have an approved portrait before the workspace opens.
      if (!enforcePortraitGate()) return;
      openAdmin();
    }
  });

  if (isAdminOpen() && !session?.isAdmin) {
    closeAdmin();
  }
}

/**
 * Close a dialog by id, ignoring "not open" cases.
 *
 * Uses closeDialog() rather than hiding the element by hand: the manual version
 * left the `dialog-locked` scroll-lock class on <body>, so a closed dialog could
 * keep the page unscrollable. That inline overflow also outranked the
 * `body.admin-active { overflow: auto }` phone rule, which is how the Newsroom
 * Panel ended up mounted but frozen.
 */
function closeDialogSafely(id) {
  if (isOpen(id)) closeDialog(id);
}

/**
 * Swap the sun/moon glyph inside the theme switch thumb so it always
 * advertises the theme you would move *to* (sun while dark, moon while light).
 */
function syncThemeIcon() {
  const icon = document.querySelector('.theme-icon');
  if (!icon) return;
  const dark = getActiveTheme() === 'dark';
  icon.classList.toggle('fa-sun', !dark);
  icon.classList.toggle('fa-moon', dark);
}

/* -------------------------------------------------------------------------- */
/* Portrait requirement                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Find this writer's own roster row.
 *
 * The roster is keyed by the username (or e-mail) the person signs in with,
 * because `staff_accounts` holds the credentials and `staff` holds the profile.
 * Returns null when there is no match — which is itself a blocked state.
 */
function myStaffRow() {
  const session = getSession();
  const login = session?.user?.username || session?.user?.email;
  if (!login) return null;

  const wanted = String(login).toLowerCase();
  return (
    store
      .listStaff()
      .find(
        (row) =>
          String(row.username || row.email || '')
            .trim()
            .toLowerCase() === wanted
      ) || null
  );
}

/**
 * Enforce "no writer features without an approved portrait".
 *
 * The Owner is exempt (the gate exists to verify writers), as is demo mode
 * (there is no server to approve against, so blocking would be a dead end).
 * Everyone else must have an approved portrait before the workspace opens.
 * @returns {boolean} true when the writer may proceed
 */
function enforcePortraitGate() {
  const session = getSession();
  if (!session?.user) return false;
  if (portraitRequirementMet(null, session)) return true;

  const row = myStaffRow();

  // Already uploaded something and it is merely awaiting review: let them in,
  // otherwise they would be locked out of the screen showing that fact.
  if (portraitRequirementSatisfiable(row)) return true;

  if (row?.portrait_status === 'rejected') {
    showToast('Your last portrait was rejected. Please upload a new one.', {
      type: 'error'
    });
  } else {
    showToast('Add a newsroom portrait before using the workspace.', {
      type: 'info'
    });
  }

  openPortraitEditor();
  return false;
}

/* -------------------------------------------------------------------------- */
/* Boot                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Start the application. Exported so a test or a future SSR path can await it.
 * @returns {Promise<void>}
 */
export async function boot() {
  const params = new URLSearchParams(window.location.search);
  const isPreview = params.get('preview') === '1';
  if (isPreview) {
    const robots = document.querySelector('meta[name="robots"]');
    if (robots) robots.setAttribute('content', 'noindex, nofollow');
  }

  /* --- 1. Theme ---------------------------------------------------------- */
  /* The published edition has ONE authority: the site_theme row on Supabase,
     read through site_theme_public. The reference is held here so the
     post-hydrate retry below can make one more attempt when the fast boot
     fetch returned nothing. */
  let publishedEdition = null;
  if (isPreview) {
    const previewTheme = normaliseThemeId(params.get('theme'));
    let previewOptions = {};
    try {
      previewOptions = JSON.parse(params.get('options') || '{}');
    } catch {
      previewOptions = {};
    }
    previewOptions = sanitizeThemeOptions(previewTheme, previewOptions);
    applyEdition(previewTheme, previewOptions, { updateCache: false });
    initThemeControls();
    syncThemeIcon();
    const mode = params.get('mode');
    if (mode === 'light' || mode === 'dark') applyTheme(mode, { persist: false });
  } else {
    applyCachedEdition();
    initThemeControls();
    syncThemeIcon();

    try {
      publishedEdition = await fetchPublishedEdition(800);
    } catch {
      publishedEdition = null;
    }
    if (publishedEdition) {
      console.log('[app] publishedEdition from server', publishedEdition);
      cacheEdition(publishedEdition.theme, publishedEdition.options);
      applyEdition(publishedEdition.theme, publishedEdition.options, { updateCache: false });
    } else {
      console.log('[app] no publishedEdition from server');
    }
  }

  /* --- Delegated image error fallback (no inline onerror attributes) --- */
  document.addEventListener('error', (event) => {
    if (event.target.tagName === 'IMG') {
      const img = event.target;
      if (!img.dataset.fallbackHandled) {
        img.dataset.fallbackHandled = '1';
        img.src = '/logo.png';
      }
    }
  }, true); // capture phase

  /* Switch print stylesheet to all media after load (replaces inline onload) */
  document.querySelectorAll('link[rel="stylesheet"][media="print"]').forEach((link) => {
    link.addEventListener('load', () => { link.media = 'all'; }, { once: true });
  });

  /* --- 2. Global dialog behaviour ---------------------------------------- */
  initDialogBehaviour();

  /* --- 3. Data ----------------------------------------------------------- */
  try {
    await store.hydrate();
  } catch (error) {
    console.error('[app] could not load publication data', error);
    showToast('Some publication data could not be loaded.', { type: 'error' });
  }

  // The block this replaces consulted store state under `publishedTheme`,
  // which nothing in the store ever produced -- only the demo seed carried a
  // hardwired 'default'. On a live site store.hydrate() then re-applied
  // Default AFTER the boot fetch had applied the Owner's edition, so every
  // refresh reset the theme for every reader. It is now a bounded honest
  // retry: if the fast fetch (800ms) returned nothing and we are neither in
  // preview nor demo mode, try once more with a realistic budget now that
  // hydration is out of the way. Edition data itself: cache paints first,
  // the server row always wins when it answers.
  if (!isPreview && !config.demoMode && !publishedEdition) {
    try {
      publishedEdition = await fetchPublishedEdition(4000);
    } catch {
      publishedEdition = null;
    }
    if (publishedEdition) {
      console.log('[app] publishedEdition from server (late)', publishedEdition);
      cacheEdition(publishedEdition.theme, publishedEdition.options);
      applyEdition(publishedEdition.theme, publishedEdition.options, { updateCache: false });
    }
  }

  /* --- 3b. Portrait cache ------------------------------------------------- */
  // Bylines are painted synchronously by `bylineSticker`, so the approved
  // portraits have to be in the cache BEFORE the first renderPublic() below —
  // otherwise every card falls back to the plain-text byline and the stickers
  // never appear. Failure is non-fatal: the plain byline is a fine fallback.
  try {
    await primePortraits();
  } catch (error) {
    console.warn('[app] portraits unavailable', error);
  }

  /* --- 4. Public view ---------------------------------------------------- */
  // Render chrome first (header, footer, nav), then determine the target view
  // from the URL and show it. This ensures the correct view is rendered for
  // prerendering and direct navigation, rather than always defaulting to publication.
  renderChrome();

  // Determine initial view from hash (priority) or clean path.
  // Hash wins for back-compat with existing links; path is the SEO-friendly fallback.
  const deepLink = window.location.hash.replace(/^#/, '') || pathToView(window.location.pathname);
  const initialView = READER_VIEWS.includes(deepLink) ? deepLink : 'publication';
  showReaderView(initialView);

  // /assignments is a section of the publication, not a standalone view.
  // If the path is /assignments (no hash), show publication and scroll to the board.
  if (
    !window.location.hash &&
    String(window.location.pathname || '').replace(/\/+$/, '').toLowerCase() === ASSIGNMENTS_PATH
  ) {
    const scrollToBoard = () => byId('assignments')?.scrollIntoView({ block: 'start' });
    if (byId('assignments')) scrollToBoard();
    else requestAnimationFrame(() => requestAnimationFrame(scrollToBoard));
  }

  initPublicInteractions();
  initReaderNavigation();

  // After hydrating from the prerendered DOM, refresh from Supabase so newly
  // published or edited stories appear in place without a full-page wipe.
  // renderPublication() updates each section by id (#today, #latest, #weekly,
  // #assignments) rather than replacing view.innerHTML, so there is no flash.
  store.refresh().catch((error) => {
    console.warn('[app] refresh after hydration failed', error);
  });

  /* --- 4b. Alerts -------------------------------------------------------- */
  // Registers the service worker, paints the opt-in bar, warns about ad
  // blockers and starts polling for the owner's broadcasts. Never throws, so a
  // device without notification support still renders the publication.
  try {
    await initAlerts();
  } catch (error) {
    console.warn('[app] notifications unavailable', error);
  }

  // Keep the public site live: any store write (from the admin workspace or a
  // second tab) repaints it without a reload. The credits roster is refetched
  // too, because the Owner can change it from the workspace at any moment.
  store.subscribe(() => {
    if (isAdminOpen()) return;
    if (readerView === 'credits') {
      const credits = byId('credits-view');
      if (credits) renderCredits(credits);
      renderChrome();
    } else if (readerView === 'gallery') {
      // Repaint the gallery, not the publication: the publication is hidden, so
      // rendering it would do invisible work and leave this page showing stale
      // categories after the Owner adds or removes one.
      renderGalleryPage();
      renderChrome();
    } else if (readerView === 'keyword') {
      // Keyword pages are prerendered static HTML — do not wipe or repaint.
    } else if (readerView === 'article') {
      // Article view renders its own content — do not wipe with publication repaint.
    } else {
      renderPublic();
    }
  });

  // The subscription above deliberately skips repaints while the workspace is
  // open, so a settings change made from inside it (branding save, breaking
  // banner, "reset all settings") would otherwise leave a stale masthead
  // behind. admin.js cannot import from here -- app.js imports admin.js -- so
  // the two talk through this event instead.
  window.addEventListener('wire:settings-changed', () => {
    if (isAdminOpen()) return;
    renderPublic();
  });

  /* --- 5. Auth ----------------------------------------------------------- */
  // Restore any persisted session first, so a returning owner lands in the
  // workspace without touching the Login button.
  try {
    await initAuth();
  } catch (error) {
    console.warn('[app] session restore failed', error);
  }

  initAuthModal((session) => {
    handleSessionChange(session);

    if (!session) return;
    closeDialogSafely('auth-modal');

    // Attribute this device's alerts to the account that just signed in.
    //
    // The staff_id on a subscription row is otherwise only written at the moment
    // permission is granted, so anyone who allowed alerts before signing in kept
    // a NULL staff_id forever: a "Specific User" broadcast skipped their device,
    // and deadline reminders had nobody to resolve. Re-linking on every
    // authenticated visit closes that. It is a no-op with no session or no stored
    // subscription, so it is safe here and must never block sign-in.
    linkSubscriptionToSession().catch((error) => {
      console.warn('[app] could not link this device to the account', error);
    });

    if (session.isAdmin) {
      showToast(
        `Welcome back, ${session.user.username || session.user.name || session.user.email}.`,
        { type: 'success' }
      );
      // Land straight in the workspace: that is what the Login button promised.
      // The Owner is exempt from the portrait gate.
      if (enforcePortraitGate()) openAdmin();
    } else {
      showToast('Signed in. This account is not on the staff roster.', {
        type: 'info'
      });
      // A rostered writer signing in still has to satisfy the portrait rule
      // before the workspace becomes usable.
      enforcePortraitGate();
    }
  });

  onAuthChange(handleSessionChange);

  /* --- 6. Environment notice (dev only) ---------------------------------- */
  if (import.meta.env?.DEV && config.demoMode) {
    console.info(
      `%c[${config.siteName}]%c demo mode — ${describeBackend().detail}`,
      'background:#8c1d11;color:#fff;padding:2px 6px;border-radius:3px;font-weight:700',
      'color:inherit'
    );
  }

  // A theme flip in another tab should repaint the toggle icon here too.
  window.addEventListener('wire:themechange', syncThemeIcon);

  document.body.classList.add('app-ready');
}

/* -------------------------------------------------------------------------- */
/* Auto-start                                                                  */
/* -------------------------------------------------------------------------- */

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}

/* -------------------------------------------------------------------------- */
/* Global safety nets                                                          */
/* -------------------------------------------------------------------------- */

// A failed request should never leave the user staring at a dead button.
window.addEventListener('unhandledrejection', (event) => {
  console.error('[app] unhandled rejection', event.reason);
  showToast('Something went wrong. Please try that again.', { type: 'error' });
});

window.addEventListener('error', (event) => {
  if (event.message) console.error('[app]', event.error || event.message);
});


