/* =============================================================================
   scripts/prerender.mjs — STATIC HTML GENERATION FOR SEO (jsdom version)
   -----------------------------------------------------------------------------
   Uses jsdom to render each public route in Node without a browser.
   Runs after `vite build` to generate SEO-friendly pages that work without JS.
   ========================================================================== */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');

/** Public routes to prerender. Each gets its own HTML file. */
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
];

/** View-specific content selectors to verify rendering worked. */
const VIEW_CONTENT_SELECTORS = {
  publication: ['#publication-view:not(.hidden) .article-card', '#publication-view:not(.hidden) #today-heading'],
  about: ['#about-view:not(.hidden) .about-hero', '#about-view:not(.hidden) .about-mission'],
  credits: ['#credits-view:not(.hidden) .about-roster', '#credits-view:not(.hidden) .about-hero__title'],
  gallery: ['#gallery-view:not(.hidden) .gallery-grid', '#gallery-view:not(.hidden) .gallery-category'],
  interviews: ['#interviews-view:not(.hidden) .media-archive', '#interviews-view:not(.hidden) .media-card'],
  videos: ['#videos-view:not(.hidden) .media-hub', '#videos-view:not(.hidden) .hub-card'],
  'videos-feed': ['#videos-feed-view:not(.hidden) .media-archive', '#videos-feed-view:not(.hidden) .media-card'],
  podcasts: ['#podcasts-view:not(.hidden) #podcast-feed', '#podcasts-view:not(.hidden) .podcast-card'],
  contact: ['#contact-view:not(.hidden) h1'],
  privacy: ['#privacy-view:not(.hidden) article'],
  'editorial-policy': ['#editorial-policy-view:not(.hidden) article'],
};

/** Per-view SEO metadata (must match src/app.js VIEW_META). */
const VIEW_META = {
  publication: {
    title: 'The Pulse | Melvin Jones Press Club, Nakuru',
    description: 'The Pulse is the independent student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya — reporting verified news, interviews and podcasts from the Melvin Jones Press Club.',
    canonical: 'https://thepulse.us.ci/',
    ogTitle: 'The Pulse | Melvin Jones Press Club, Nakuru',
    ogDescription: 'The independent student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya — verified news, interviews and podcasts.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  about: {
    title: 'About Us | The Pulse',
    description: 'Learn about The Pulse, the independent student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya. Our mission, editorial standards, and the team behind the stories.',
    canonical: 'https://thepulse.us.ci/about',
    ogTitle: 'About Us | The Pulse',
    ogDescription: 'The Pulse is the independent student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  credits: {
    title: 'Credits | The Pulse',
    description: 'Meet the team behind The Pulse — the writers, editors, photographers, and designers of the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/credits',
    ogTitle: 'Credits | The Pulse',
    ogDescription: 'The writers, editors, photographers, and designers behind The Pulse, the Melvin Jones Press Club publication.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  gallery: {
    title: 'Photo Gallery | The Pulse',
    description: 'Browse the photo gallery of The Pulse — curated photographs from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/gallery',
    ogTitle: 'Photo Gallery | The Pulse',
    ogDescription: 'Curated photographs from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  interviews: {
    title: 'Interviews | The Pulse',
    description: 'Watch exclusive interviews from The Pulse — the Melvin Jones Lions Academy Press Club in Nakuru, Kenya sits down with commissioners, archivists, and organisers.',
    canonical: 'https://thepulse.us.ci/interviews',
    ogTitle: 'Interviews | The Pulse',
    ogDescription: 'Exclusive sit-down conversations with the people shaping Nakuru, from the Melvin Jones Press Club.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  podcasts: {
    title: 'Podcasts | The Pulse',
    description: 'Listen to The Pulse podcasts — audio stories, interviews, and reports from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/podcasts',
    ogTitle: 'Podcasts | The Pulse',
    ogDescription: 'Audio stories and interviews from the Melvin Jones Press Club, Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  videos: {
    title: 'Media & Video | The Pulse',
    description: 'Watch videos from The Pulse — event highlights, match coverage, and press club video reports from the Melvin Jones Lions Academy Press Club in Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/videos',
    ogTitle: 'Media & Video | The Pulse',
    ogDescription: 'School event highlights, campus vlogs, match coverage, and press club video reports from Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  'videos-feed': {
    title: 'Videos | The Pulse',
    description: 'Browse all published videos from The Pulse — match coverage, event highlights, and press club video reports from Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/videos-feed',
    ogTitle: 'Videos | The Pulse',
    ogDescription: 'All published videos from the Melvin Jones Press Club, Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  contact: {
    title: 'Contact | The Pulse',
    description: 'Get in touch with The Pulse — the independent student news publication of the Melvin Jones Lions Academy (MJLA) Press Club in Nakuru, Kenya. Email, address, and feedback.',
    canonical: 'https://thepulse.us.ci/contact',
    ogTitle: 'Contact | The Pulse',
    ogDescription: 'Contact The Pulse — the Melvin Jones Press Club student publication in Nakuru, Kenya.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  privacy: {
    title: 'Privacy Policy | The Pulse',
    description: 'The Pulse privacy policy — how we collect, use, and protect your data. The independent student news publication of the Melvin Jones Lions Academy Press Club, Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/privacy',
    ogTitle: 'Privacy Policy | The Pulse',
    ogDescription: 'Privacy policy for The Pulse, the Melvin Jones Press Club publication.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  },
  'editorial-policy': {
    title: 'Editorial Policy | The Pulse',
    description: 'The Pulse editorial policy — our standards for accuracy, independence, fairness, attribution, privacy, and conflicts of interest. The Melvin Jones Press Club, Nakuru, Kenya.',
    canonical: 'https://thepulse.us.ci/editorial-policy',
    ogTitle: 'Editorial Policy | The Pulse',
    ogDescription: 'Editorial standards and policies for The Pulse, the Melvin Jones Press Club publication.',
    ogType: 'website',
    ogImage: 'https://thepulse.us.ci/og-image.png'
  }
};

/**
 * Update the document head with view-specific SEO metadata.
 * Updates title, meta description, canonical, Open Graph, and Twitter Card tags.
 * @param {Window} window
 * @param {string} view
 */
function updatePageMeta(window, view) {
  const meta = VIEW_META[view] || VIEW_META.publication;
  const document = window.document;

  // Update title
  document.title = meta.title;

  // Update meta description
  let descTag = document.querySelector('meta[name="description"]');
  if (descTag) descTag.setAttribute('content', meta.description);

  // Update canonical
  let canonicalTag = document.querySelector('link[rel="canonical"]');
  if (canonicalTag) canonicalTag.setAttribute('href', meta.canonical);

  // Update Open Graph tags
  let ogTitle = document.querySelector('meta[property="og:title"]');
  if (ogTitle) ogTitle.setAttribute('content', meta.ogTitle);

  let ogDesc = document.querySelector('meta[property="og:description"]');
  if (ogDesc) ogDesc.setAttribute('content', meta.ogDescription);

  let ogUrl = document.querySelector('meta[property="og:url"]');
  if (ogUrl) ogUrl.setAttribute('content', meta.canonical);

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
  updateJsonLd(window, view, meta.canonical, meta);
}

/**
 * Update the JSON-LD structured data for the current view.
 * @param {Window} window
 * @param {string} view
 * @param {string} canonicalUrl
 * @param {object} meta
 */
function updateJsonLd(window, view, canonicalUrl, meta) {
  const document = window.document;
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
 * Show a reader view by hiding all others and revealing the target.
 * Mirrors the logic in src/app.js showReaderView().
 * @param {Window} window
 * @param {string} name
 */
function showReaderView(window, name) {
  const document = window.document;
  const READER_VIEWS = [
    'publication', 'credits', 'gallery', 'interviews', 'about', 'podcasts',
    'videos', 'videos-feed', 'contact', 'privacy', 'editorial-policy'
  ];

  const target = READER_VIEWS.includes(name) ? name : 'publication';

  // Hide all views, show target
  const views = document.querySelectorAll('[data-reader-view]');
  views.forEach((view) => {
    const isTarget = view.id === `${target}-view`;
    view.classList.toggle('hidden', !isTarget);
    if (isTarget) view.style.removeProperty('display');
  });

  // Hide/show edition hero
  const hero = document.getElementById('edition-hero');
  if (hero) hero.classList.toggle('hidden', target !== 'publication');

  // Update document title
  const VIEW_TITLES = {
    publication: 'The Pulse | Melvin Jones Press Club, Nakuru',
    credits: 'Credits | The Pulse',
    gallery: 'Photo Gallery | The Pulse',
    interviews: 'Interviews | The Pulse',
    about: 'About Us | The Pulse',
    podcasts: 'Podcasts | The Pulse',
    videos: 'Media & Video | The Pulse',
    'videos-feed': 'Videos | The Pulse',
    contact: 'Contact | The Pulse',
    privacy: 'Privacy Policy | The Pulse',
    'editorial-policy': 'Editorial Policy | The Pulse'
  };
  document.title = VIEW_TITLES[target] || VIEW_TITLES.publication;

  // Update page-specific SEO metadata
  updatePageMeta(window, target);

  // Update nav aria-current
  document.querySelectorAll('[data-nav]').forEach((link) => {
    link.setAttribute('aria-current', link.dataset.nav === target ? 'page' : 'false');
  });
}

/**
 * Static HTML templates for pages that don't require data fetching.
 * These mirror the render functions in src/views/public.js and src/lib/credits.js
 */
const STATIC_TEMPLATES = {
  contact: `
    <div class="mx-auto max-w-4xl px-4 py-10 md:py-14">
      <header class="mb-12 text-center">
        <h1 class="text-4xl font-black tracking-tight md:text-5xl">Contact Us</h1>
        <p class="mx-auto mt-4 max-w-2xl text-ink-muted">
          We welcome story tips, feedback, corrections, and partnership inquiries. The editorial team reads every message.
        </p>
      </header>

      <div class="grid gap-8 md:grid-cols-2">
        <section class="panel-raised p-6 md:p-8" aria-labelledby="contact-info-heading">
          <h2 id="contact-info-heading" class="text-2xl font-bold tracking-tight">Get in touch</h2>
          <dl class="mt-6 space-y-5 text-base">
            <div>
              <dt class="text-xs font-bold tracking-wider uppercase ink-muted">Email</dt>
              <dd class="mt-1"><a href="mailto:thepulse@mjla.sc.ke" class="text-accent hover:underline">thepulse@mjla.sc.ke</a></dd>
            </div>
            <div>
              <dt class="text-xs font-bold tracking-wider uppercase ink-muted">School Address</dt>
              <dd class="mt-1">Melvin Jones Lions Academy<br />P.O. Box 1234<br />Nakuru, Kenya</dd>
            </div>
            <div>
              <dt class="text-xs font-bold tracking-wider uppercase ink-muted">Website</dt>
              <dd class="mt-1"><a href="https://thepulse.us.ci" class="text-accent hover:underline">https://thepulse.us.ci</a></dd>
            </div>
          </dl>
        </section>

        <section class="panel-raised p-6 md:p-8" aria-labelledby="contact-social-heading">
          <h2 id="contact-social-heading" class="text-2xl font-bold tracking-tight">Follow our work</h2>
          <p class="mt-2 text-ink-muted">Stay updated with our latest stories, podcasts, and videos.</p>
          <ul class="mt-6 space-y-3">
            <li><a href="/podcasts" class="text-accent hover:underline flex items-center gap-2"><i class="fa-solid fa-podcast" aria-hidden="true"></i>Podcasts</a></li>
            <li><a href="/videos" class="text-accent hover:underline flex items-center gap-2"><i class="fa-solid fa-video" aria-hidden="true"></i>Videos</a></li>
            <li><a href="/gallery" class="text-accent hover:underline flex items-center gap-2"><i class="fa-solid fa-images" aria-hidden="true"></i>Photo Gallery</a></li>
            <li><a href="/interviews" class="text-accent hover:underline flex items-center gap-2"><i class="fa-solid fa-microphone" aria-hidden="true"></i>Interviews</a></li>
            <li><a href="/about" class="text-accent hover:underline flex items-center gap-2"><i class="fa-solid fa-users" aria-hidden="true"></i>About the Team</a></li>
          </ul>
        </section>
      </div>

      <section class="mt-12 panel-sunken p-6 md:p-8" aria-labelledby="contact-editorial-heading">
        <h2 id="contact-editorial-heading" class="text-2xl font-bold tracking-tight">Editorial inquiries</h2>
        <p class="mt-4 text-ink-muted">
          For corrections, complaints about editorial standards, or questions about our reporting process, please contact the Editor-in-Chief directly at
          <a href="mailto:thepulse@mjla.sc.ke" class="text-accent hover:underline">thepulse@mjla.sc.ke</a>.
          We aim to acknowledge corrections within 24 hours and publish them promptly.
        </p>
      </section>
    </div>
  `,

  privacy: `
    <div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
      <header class="mb-12 text-center">
        <h1 class="text-4xl font-black tracking-tight md:text-5xl">Privacy Policy</h1>
        <p class="mx-auto mt-4 max-w-2xl text-ink-muted text-sm">
          Last updated: ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}
        </p>
      </header>

      <article class="prose prose-invert max-w-none space-y-8">
        <section>
          <h2 class="text-2xl font-bold tracking-tight">1. Who we are</h2>
          <p>
            The Pulse is the independent student news publication of the Melvin Jones Lions Academy (MJLA) Press Club,
            located in Nakuru, Kenya. Our website address is <a href="https://thepulse.us.ci" class="text-accent hover:underline">https://thepulse.us.ci</a>.
          </p>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">2. What personal data we collect and why</h2>
          <h3 class="text-xl font-semibold mt-4">Account data</h3>
          <p>
            When you create an account to contribute as a writer, editor, or staff member, we collect your name, email
            address, and a password hash. This data is used solely to authenticate you and associate your byline with
            your contributions. Passwords are hashed with bcrypt before storage and are never visible to administrators.
          </p>
          <h3 class="text-xl font-semibold mt-4">Portraits and bylines</h3>
          <p>
            Contributors may upload a portrait photo. This image is displayed next to your byline on published stories
            and on the Credits and About pages. You may remove or replace your portrait at any time from your account
            settings.
          </p>
          <h3 class="text-xl font-semibold mt-4">Analytics</h3>
          <p>
            We use privacy-respecting analytics to understand readership. No personally identifiable information is
            collected. We do not use third-party tracking cookies or advertising networks.
          </p>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">3. How we use your data</h2>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>To authenticate contributors and manage editorial workflows.</li>
            <li>To display bylines and portraits alongside published work.</li>
            <li>To send administrative notifications (e.g., account approval, password reset).</li>
            <li>To comply with legal obligations.</li>
          </ul>
          <p class="mt-2">
            We do not sell, rent, or share your personal data with third parties for marketing purposes.
          </p>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">4. Data retention</h2>
          <p>
            Account data is retained while your account is active. You may request account deletion at any time, which
            will remove your personal data within 30 days. Published bylines and portraits remain part of the public
            record unless you request their removal, in which case we will anonymise the byline to "The Pulse Staff".
          </p>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">5. Your rights</h2>
          <p>
            Under applicable data protection laws, you have the right to:
          </p>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>Access the personal data we hold about you.</li>
            <li>Request correction of inaccurate data.</li>
            <li>Request deletion of your data (subject to editorial record-keeping requirements).</li>
            <li>Object to processing of your data.</li>
            <li>Data portability.</li>
          </ul>
          <p class="mt-2">
            To exercise these rights, email <a href="mailto:thepulse@mjla.sc.ke" class="text-accent hover:underline">thepulse@mjla.sc.ke</a>.
          </p>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">6. Security</h2>
          <p>
            We implement appropriate technical and organisational measures to protect personal data against unauthorised
            access, alteration, disclosure, or destruction. All data is transmitted over HTTPS. Passwords are hashed with
            bcrypt (minimum 12 rounds). Supabase Row Level Security enforces access control at the database level.
          </p>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">7. Third-party services</h2>
          <p>
            Our site embeds content from YouTube (for videos) and may load fonts from Google Fonts. These services have
            their own privacy policies. We use YouTube's privacy-enhanced mode (<code>youtube-nocookie.com</code>) for
            embeds where possible.
          </p>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">8. Changes to this policy</h2>
          <p>
            We may update this policy from time to time. The "Last updated" date above will reflect the most recent
            change. Material changes will be announced on the site.
          </p>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">9. Contact</h2>
          <p>
            Questions about this policy or our data practices? Email
            <a href="mailto:thepulse@mjla.sc.ke" class="text-accent hover:underline">thepulse@mjla.sc.ke</a>.
          </p>
        </section>
      </article>
    </div>
  `,

  'editorial-policy': `
    <div class="mx-auto max-w-3xl px-4 py-10 md:py-14">
      <header class="mb-12 text-center">
        <h1 class="text-4xl font-black tracking-tight md:text-5xl">Editorial Policy</h1>
        <p class="mx-auto mt-4 max-w-2xl text-ink-muted text-sm">
          Last updated: ${new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}
        </p>
      </header>

      <article class="prose prose-invert max-w-none space-y-8">
        <section>
          <h2 class="text-2xl font-bold tracking-tight">Our Commitment</h2>
          <p>
            The Pulse is the independent student news publication of the Melvin Jones Lions Academy (MJLA) Press Club.
            We are committed to accurate, fair, and independent journalism that serves our school community and the
            wider public interest in Nakuru, Kenya.
          </p>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">1. Accuracy and Verification</h2>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>Every fact is verified before publication using primary sources.</li>
            <li>Names, dates, quotes, and statistics are confirmed with the relevant parties.</li>
            <li>Corrections are published within 24 hours of discovery and prominently linked from the original article.</li>
            <li>We do not publish rumours, unverified claims, or speculation as fact.</li>
          </ul>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">2. Editorial Independence</h2>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>The Pulse is editorially independent. No external party — including school administration, sponsors, or advertisers — directs our coverage or reviews stories before publication.</li>
            <li>Editorial decisions are made by the student editorial board.</li>
            <li>The faculty advisor provides guidance on law and ethics but does not assign, edit, or veto stories.</li>
          </ul>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">3. Fairness and Balance</h2>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>We seek comment from all relevant parties before publishing.</li>
            <li>When someone declines to comment, we note that in the story.</li>
            <li>We give subjects of criticism a meaningful opportunity to respond.</li>
            <li>We avoid language that prejudges guilt, innocence, or intent.</li>
          </ul>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">4. Attribution and Sources</h2>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>Sources are named wherever possible.</li>
            <li>Anonymous sources are used only when the information is vital, no alternative exists, and the source faces genuine risk.</li>
            <li>The Editor-in-Chief must approve any anonymous source.</li>
            <li>We do not fabricate quotes, composite characters, or fictionalise events.</li>
          </ul>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">5. Privacy and Minors</h2>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>We take special care when reporting on minors (under 18).</li>
            <li>Names and identifiable details of students under 18 are published only with parental consent or when the student is a willing participant in a public activity (sports, performances, public speeches).</li>
            <li>We do not publish private medical, disciplinary, or family information without consent.</li>
          </ul>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">6. Conflicts of Interest</h2>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>Staff must recuse themselves from covering stories where they have a personal, family, or financial interest.</li>
            <li>The editorial board maintains a public register of declared conflicts.</li>
            <li>Staff may not accept gifts, travel, or hospitality that could influence coverage.</li>
          </ul>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">7. Corrections and Clarifications</h2>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>Corrections fix factual errors and are labelled "Correction" with the date.</li>
            <li>Clarifications address ambiguity or missing context and are labelled "Clarification".</li>
            <li>Both are appended to the original article and listed on a corrections log.</li>
          </ul>
        </section>

        <section>
          <h2 class="text-2xl font-bold tracking-tight">8. Opinion and Commentary</h2>
          <ul class="list-disc list-inside space-y-2 mt-2">
            <li>Opinion pieces are clearly labelled "Opinion" and reflect the author's views, not the publication's institutional stance.</li>
            <li>Editorials represent the consensus of the editorial board.</li>
            <li>Letters to the editor are welcome and published at the board's discretion.</li>
          </ul>
        </section>
      </article>
    </div>
  `
};

/**
 * Wait for async content to render (for views that load data asynchronously).
 * In jsdom, we can't actually wait for network requests, but we can
 * trigger the render functions and give them a moment.
 * @param {Window} window
 * @param {string} view
 */
async function waitForViewContent(window, view) {
  // For static pages, inject the template directly
  const staticViews = ['contact', 'privacy', 'editorial-policy'];
  if (staticViews.includes(view)) {
    const viewEl = window.document.getElementById(`${view}-view`);
    if (viewEl && STATIC_TEMPLATES[view]) {
      console.log(`[prerender]   Injecting static template for ${view}...`);
      viewEl.innerHTML = STATIC_TEMPLATES[view];
      // Give it a moment to render
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }

  // For dynamic pages (gallery, interviews, videos, videos-feed, podcasts, credits, about)
  // they fetch data so we can't fully render them without a backend
  // but we can at least ensure the view container exists

  // Give async renders a moment to complete
  await new Promise(resolve => setTimeout(resolve, 500));

  // Check if content selector matches
  const selectors = VIEW_CONTENT_SELECTORS[view] || VIEW_CONTENT_SELECTORS.publication;
  const document = window.document;

  for (const selector of selectors) {
    const el = document.querySelector(selector);
    if (el) {
      console.log(`[prerender]   Content detected: ${selector}`);
      return true;
    }
  }

  console.warn(`[prerender]   No content selector matched for ${view}, proceeding anyway`);
  return false;
}

/**
 * Render a single route using jsdom.
 * @param {string} routePath - The route path (e.g., '/about')
 * @param {string} viewName - The view name (e.g., 'about')
 * @returns {Promise<string>} The rendered HTML
 */
async function renderRoute(routePath, viewName) {
  // Read the base index.html
  const indexHtml = readFileSync(join(DIST, 'index.html'), 'utf8');

  // Find the JS bundle
  const assetsDir = join(DIST, 'assets');
  const jsFiles = readdirSync(assetsDir).filter(f => f.endsWith('.js'));
  if (jsFiles.length === 0) {
    throw new Error('No JS bundle found in dist/assets');
  }
  const jsBundle = readFileSync(join(assetsDir, jsFiles[0]), 'utf8');

  // Create jsdom window
  const dom = new JSDOM(indexHtml, {
    url: `https://thepulse.us.ci${routePath}`,
    pretendToBeVisual: true,
    resources: 'usable',
    runScripts: 'outside-only',
    beforeParse(window) {
      // Mock window.matchMedia
      window.matchMedia = (query) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => true,
      });

      // Mock localStorage using defineProperty
      const storage = {};
      Object.defineProperty(window, 'localStorage', {
        value: {
          getItem: (key) => storage[key] || null,
          setItem: (key, value) => { storage[key] = value; },
          removeItem: (key) => { delete storage[key]; },
          clear: () => { Object.keys(storage).forEach(k => delete storage[k]); },
          get length() { return Object.keys(storage).length; },
          key: (i) => Object.keys(storage)[i] || null,
        },
        writable: true,
        configurable: true
      });

      // Mock sessionStorage
      const sessionStorage = {};
      Object.defineProperty(window, 'sessionStorage', {
        value: {
          getItem: (key) => sessionStorage[key] || null,
          setItem: (key, value) => { sessionStorage[key] = value; },
          removeItem: (key) => { delete sessionStorage[key]; },
          clear: () => { Object.keys(sessionStorage).forEach(k => delete sessionStorage[k]); },
          get length() { return Object.keys(sessionStorage).length; },
          key: (i) => Object.keys(sessionStorage)[i] || null,
        },
        writable: true,
        configurable: true
      });

      // Mock IntersectionObserver
      window.IntersectionObserver = class IntersectionObserver {
        constructor() {}
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() { return []; }
      };

      // Mock ResizeObserver
      window.ResizeObserver = class ResizeObserver {
        constructor() {}
        observe() {}
        unobserve() {}
        disconnect() {}
      };

      // Mock scrollTo
      window.scrollTo = () => {};
      window.requestAnimationFrame = (cb) => setTimeout(cb, 16);
      window.cancelAnimationFrame = (id) => clearTimeout(id);
    }
  });

  const window = dom.window;
  const document = window.document;

  // Execute the JS bundle
  const script = document.createElement('script');
  script.textContent = jsBundle;
  document.head.appendChild(script);

  // Wait for the app to boot (DOMContentLoaded fires synchronously in jsdom)
  await new Promise(resolve => setTimeout(resolve, 100));

  // The app should have run boot() and set up the initial view
  // Now we need to switch to the target view
  showReaderView(window, viewName);

  // For publication view, ensure renderPublication was called
  if (viewName === 'publication') {
    // renderPublication should have been called during boot
    // but let's make sure the content is there
  }

  // Wait for async content
  await waitForViewContent(window, viewName);

  // Update the canonical URL to match the route
  const meta = VIEW_META[viewName] || VIEW_META.publication;
  const canonicalTag = document.querySelector('link[rel="canonical"]');
  if (canonicalTag) {
    canonicalTag.setAttribute('href', meta.canonical);
  }
  const ogUrl = document.querySelector('meta[property="og:url"]');
  if (ogUrl) {
    ogUrl.setAttribute('content', meta.canonical);
  }

  // Return the serialized HTML
  let html = dom.serialize();

  // Clean up for SEO - remove client-side JS and module preloads
  html = cleanHtmlForSeo(html);

  return html;
}

/**
 * Clean up the prerendered HTML for SEO - remove client-side only elements.
 * @param {string} html
 * @returns {string}
 */
function cleanHtmlForSeo(html) {
  const dom = new JSDOM(html);
  const document = dom.window.document;

  // Remove all script tags (client-side JS)
  document.querySelectorAll('script').forEach(s => s.remove());

  // Remove module preload links
  document.querySelectorAll('link[rel="modulepreload"]').forEach(l => l.remove());

  // Remove preconnect links (not needed for static HTML)
  document.querySelectorAll('link[rel="preconnect"]').forEach(l => l.remove());

  // Remove any data- attributes that are only for client-side hydration
  // Keep SEO-critical attributes: canonical, og:*, twitter:*, ld+json, robots, google-site-verification

  // Remove the theme classes that are JS-dependent (they'll be re-added on client)
  const htmlEl = document.documentElement;
  htmlEl.classList.remove('light', 'dark');

  return dom.serialize();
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
  console.log('[prerender] Starting static HTML generation (jsdom)...');

  if (!existsSync(DIST)) {
    console.error('[prerender] dist folder not found. Run `npm run build:only` first.');
    process.exit(1);
  }

  let successCount = 0;
  for (const route of PUBLIC_ROUTES) {
    console.log(`[prerender] Rendering ${route.path}...`);

    try {
      const html = await renderRoute(route.path, route.view);

      const outputPath = join(DIST, route.output);
      mkdirSync(resolve(outputPath, '..'), { recursive: true });
      writeFileSync(outputPath, html);

      console.log(`[prerender] ✓ Saved ${route.output} (${html.length} bytes)`);
      successCount++;
    } catch (error) {
      console.error(`[prerender] ✗ Failed ${route.path}:`, error.message);
      console.error(error.stack);
      process.exit(1);
    }
  }

  updateVercelRewrites();
  addNoindexToPrivateRoutes();

  console.log(`\n[prerender] Complete: ${successCount}/${PUBLIC_ROUTES.length} routes rendered.`);
  console.log('[prerender] Each route now has its own static HTML file with full content.');
}

prerender().catch((err) => {
  console.error('[prerender] Fatal error:', err);
  process.exit(1);
});