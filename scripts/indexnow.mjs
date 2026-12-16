/* =============================================================================
   scripts/indexnow.mjs — INDEXNOW URL SUBMISSION
   -----------------------------------------------------------------------------
   Submits new and changed URLs to Bing's IndexNow API
   (https://www.indexnow.org). Requires the verification key file at
   public/<key>.txt and the INDEXNOW_KEY env var set to the same value.

   Usage:  node scripts/indexnow.mjs "https://thepulse.us.ci/news/some-slug-abc12345"
           node scripts/indexnow.mjs "https://thepulse.us.ci/news/url-1" "https://thepulse.us.ci/news/url-2"

   The key file must be served at https://thepulse.us.ci/<KEY>.txt
   ========================================================================== */

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const BASE_URL = 'https://thepulse.us.ci';

// The IndexNow key — must match the file at public/<KEY>.txt
const INDEXNOW_KEY = process.env.INDEXNOW_KEY || '29921b1aaa08abff25a1275b83cdec9287a71052eaebcd2277ec1932fbc4e2f8';

function verifyKeyFile() {
  const keyFile = resolve(ROOT, 'public', `${INDEXNOW_KEY}.txt`);
  if (!existsSync(keyFile)) {
    console.error(`[indexnow] Key file not found: public/${INDEXNOW_KEY}.txt`);
    console.error(`[indexnow] Create it with: echo "${INDEXNOW_KEY}" > public/${INDEXNOW_KEY}.txt`);
    process.exit(1);
  }
  const content = readFileSync(keyFile, 'utf8').trim();
  if (content !== INDEXNOW_KEY) {
    console.error(`[indexnow] Key file content does not match INDEXNOW_KEY env var`);
    process.exit(1);
  }
}

async function submitUrls(urls) {
  verifyKeyFile();

  const body = {
    host: 'thepulse.us.ci',
    key: INDEXNOW_KEY,
    urlList: urls,
  };

  try {
    const response = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(body),
    });

    if (response.ok) {
      console.log(`[indexnow] Submitted ${urls.length} URL(s): ${response.status}`);
      for (const url of urls) {
        console.log(`[indexnow]   ✓ ${url}`);
      }
    } else {
      const text = await response.text();
      console.error(`[indexnow] Failed: ${response.status} ${response.statusText}`);
      console.error(`[indexnow]   Response: ${text}`);
      process.exit(1);
    }
  } catch (err) {
    console.error('[indexnow] Error:', err.message);
    process.exit(1);
  }
}

const urls = process.argv.slice(2);
if (urls.length === 0) {
  console.error('[indexnow] Usage: node scripts/indexnow.mjs <url1> [url2] ...');
  process.exit(1);
}

submitUrls(urls).catch((err) => {
  console.error('[indexnow] Fatal:', err.message);
  process.exit(1);
});
