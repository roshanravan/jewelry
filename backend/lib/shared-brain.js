/**
 * Rayan Gems Inc. — Bundled Local Fallback & Edge-Cached Loader for Shared Gem Brain (v1.2.0)
 *
 * Mirrors the public-safe JSON registries under frontend/shared-gem-brain/ directly
 * into the Cloudflare Worker bundle so Concierge stays 100% operational if the remote
 * GitHub Pages URL is temporarily unreachable. Zero secrets, zero pricing, zero PII.
 */

import BUNDLED_MANIFEST from '../../frontend/shared-gem-brain/manifest.json' with { type: 'json' };
import BUNDLED_SIGNED_HOUSES from '../../frontend/shared-gem-brain/signed-houses.json' with { type: 'json' };
import BUNDLED_WATCH_BRANDS from '../../frontend/shared-gem-brain/watch-brands.json' with { type: 'json' };
import BUNDLED_WATCH_TAXONOMY from '../../frontend/shared-gem-brain/watch-taxonomy.json' with { type: 'json' };
import BUNDLED_PLAQUE_TAGS from '../../frontend/shared-gem-brain/plaque-tags.json' with { type: 'json' };

const BUNDLED_REGISTRY_MAP = {
  'manifest.json': BUNDLED_MANIFEST,
  'signed-houses.json': BUNDLED_SIGNED_HOUSES,
  'watch-brands.json': BUNDLED_WATCH_BRANDS,
  'watch-taxonomy.json': BUNDLED_WATCH_TAXONOMY,
  'plaque-tags.json': BUNDLED_PLAQUE_TAGS,
};

const isolateBundleCache = new Map();

export function getBundledSharedBrainCatalog() {
  return {
    manifest: BUNDLED_MANIFEST,
    signedHouses: BUNDLED_SIGNED_HOUSES,
    watchBrands: BUNDLED_WATCH_BRANDS,
    watchTaxonomy: BUNDLED_WATCH_TAXONOMY,
    plaqueTags: BUNDLED_PLAQUE_TAGS,
  };
}

/**
 * Fetches a public-safe shared-gem-brain JSON artifact with short-TTL edge caching
 * and automatic bundled fallback.
 */
export async function loadSharedBrainArtifact(
  filename,
  env = {},
  { fetcher = globalThis.fetch, cache = null } = {}
) {
  const fallback = BUNDLED_REGISTRY_MAP[filename];
  if (!fallback) {
    throw new Error(`Unknown shared-gem-brain artifact: ${filename}`);
  }

  const ttlSec = Math.max(60, Number(env?.SHARED_BRAIN_TTL_SEC || BUNDLED_MANIFEST.cache_ttl_seconds || 600));
  const now = Date.now();
  const cached = isolateBundleCache.get(filename);
  if (cached && now < cached.expiresAt) {
    return { data: cached.data, source: cached.source };
  }

  const baseUrl = String(env?.SHARED_BRAIN_BASE_URL || BUNDLED_MANIFEST.published_base_url || '')
    .trim()
    .replace(/\/+$/, '');

  if (!baseUrl || typeof fetcher !== 'function') {
    return { data: fallback, source: 'bundled' };
  }

  const url = `${baseUrl}/${filename}`;
  const edgeCache = cache || (typeof caches !== 'undefined' ? caches.default : null);

  try {
    if (edgeCache && typeof Request !== 'undefined') {
      const hit = await edgeCache.match(new Request(url, { method: 'GET' }));
      if (hit) {
        const json = await hit.json();
        if (json && json.schema_version) {
          isolateBundleCache.set(filename, { data: json, expiresAt: now + ttlSec * 1000, source: 'edge-cache' });
          return { data: json, source: 'edge-cache' };
        }
      }
    }

    const res = await fetcher(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(2500) : undefined,
    });
    if (res && res.ok) {
      const json = await res.json();
      if (json && json.schema_version) {
        isolateBundleCache.set(filename, { data: json, expiresAt: now + ttlSec * 1000, source: 'remote' });
        if (edgeCache && typeof Request !== 'undefined' && typeof Response !== 'undefined') {
          await edgeCache
            .put(
              new Request(url, { method: 'GET' }),
              new Response(JSON.stringify(json), {
                headers: {
                  'Content-Type': 'application/json; charset=utf-8',
                  'Cache-Control': `public, max-age=${ttlSec}`,
                },
              })
            )
            .catch(() => {});
        }
        return { data: json, source: 'remote' };
      }
    }
  } catch {
    // Fall back cleanly to bundled local copy
  }

  isolateBundleCache.set(filename, { data: fallback, expiresAt: now + 60_000, source: 'bundled-fallback' });
  return { data: fallback, source: 'bundled-fallback' };
}

export function resetSharedBrainCacheForTests() {
  isolateBundleCache.clear();
}
