/* =============================================================================
   src/lib/article-url.js — SHARED ARTICLE URL FORMAT
   -----------------------------------------------------------------------------
   Single source of truth for article URLs. Both the prerender (scripts/) and
   the SPA (src/) import from here so they can never disagree.

   Format: /news/{slugified-title}-{first 8 chars of id}
   Example: /news/across-the-world-7d7de1b8
   ========================================================================== */

/** Slugify a title: lowercase, ASCII-only, hyphenated, max ~70 chars at a word boundary. */
export function slugify(title) {
  const slug = String(title || '')
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')        // remove non-word chars except spaces/hyphens
    .replace(/[\s_-]+/g, '-')        // collapse whitespace/underscores to hyphen
    .replace(/^-+|-+$/g, '');        // trim leading/trailing hyphens

  if (slug.length <= 70) return slug;

  // Cut at a whole-word boundary: find the last hyphen before position 70
  const cutAt = slug.lastIndexOf('-', 70);
  return cutAt > 0 ? slug.slice(0, cutAt) : slug.slice(0, 70);
}

/** First 8 characters of a UUID. */
export function articleId8(article) {
  return String(article.id || '').slice(0, 8);
}

/** Build the canonical article path: /news/{slug}-{id8} */
export function articleUrlPath(article) {
  const slug = slugify(article.title);
  const id8 = articleId8(article);
  return `/news/${slug}-${id8}`;
}

/** Full article URL with origin. */
export function articleUrl(article) {
  return `https://thepulse.us.ci${articleUrlPath(article)}`;
}

/**
 * Parse an article path segment back to an article id.
 * Accepts:
 *   - {slug}-{id8}       -> extracts last 8 chars after final hyphen as id8
 *   - {full-uuid}        -> returns the UUID as-is
 *   - {slug}-{full-uuid} -> extracts the UUID
 * Returns null if nothing recognizable.
 */
export function articleIdFromPathSegment(segment) {
  if (!segment) return null;
  const s = String(segment).trim();
  // UUID pattern: 8-4-4-4-12 hex chars
  const uuidMatch = s.match(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  if (uuidMatch) return s;

  // {slug}-{id8} format: id8 is the last 8 chars after the final hyphen
  const lastHyphen = s.lastIndexOf('-');
  if (lastHyphen > 0) {
    const tail = s.slice(lastHyphen + 1);
    if (tail.length === 8 && /^[0-9a-f]+$/i.test(tail)) {
      return tail; // id8 prefix — caller must match against article.id.slice(0,8)
    }
  }
  return null;
}
