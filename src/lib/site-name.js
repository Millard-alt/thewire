/* =============================================================================
   src/lib/site-name.js — SINGLE SOURCE OF TRUTH FOR THE PUBLIC SITE NAME
   -----------------------------------------------------------------------------
   One value, used everywhere the public name appears:

   • prerendered HTML (scripts/prerender.mjs) — SEO titles, schema JSON-LD,
     organization name, isPartOf, intro standfirst
   • SPA (src/app.js) — VIEW_TITLES for <title> on every route
   • Masthead + footer (src/views/public.js) — renderMasthead() h1/foot and the
     homepage intro sentence
   • Footer copyright (index.html static, set at runtime by renderMasthead)

   The admin `branding.title` setting is CLEARLY REMOVED from controlling the
   public name. It is no longer read by renderMasthead() or by any public
   renderer. The public name is this constant, full stop. The admin can still
   set branding.subtitle and branding.edition (tagline and edition line), but
   the publication's name itself is fixed here so prerendered HTML and the live
   SPA can never disagree.
   ========================================================================== */

export const SITE_NAME = 'The Pulse';
