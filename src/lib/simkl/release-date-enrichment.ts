import { activeProfileId } from "@/lib/active-profile-id";
import { get } from "@/lib/providers/tmdb/tmdb-client";
import { getLocalCache, saveLocalCache, type SimklCacheItem } from "./activities/store";
import {
  needsReleaseDateFetch,
  resolveTmdbTarget,
  type TmdbTarget,
} from "./release-date";

/** Pace TMDB requests under its ~40 requests / 10s limit. */
const ENRICHMENT_REQUEST_DELAY_MS = 300;
/** Persist progress this often so closing the tab mid-run loses little. */
const SAVE_BATCH_SIZE = 10;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetch one title's release date from TMDB. Returns the "YYYY-MM-DD" date,
 * null when TMDB answered but has no date (TBA), and undefined on failure
 * (network error, unknown id, bad key) so the caller leaves the item alone.
 */
async function fetchReleaseDate(
  tmdbKey: string,
  target: TmdbTarget,
): Promise<string | null | undefined> {
  const raw = await get<{ release_date?: string; first_air_date?: string }>(
    tmdbKey,
    `${target.kind}/${target.id}`,
  ).catch(() => null);
  if (!raw) return undefined;
  const value = target.kind === "movie" ? raw.release_date : raw.first_air_date;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return value.slice(0, 10);
}

let activeEnrichment: Promise<boolean> | null = null;

/**
 * Fill in full TMDB release dates for Simkl library items that need one, in
 * the background. Safe to call repeatedly and concurrently (concurrent calls
 * share one run); never throws, so the Library keeps working when TMDB is
 * unreachable. Returns true when any cached date changed.
 */
export function enrichSimklReleaseDates(tmdbKey: string): Promise<boolean> {
  if (activeEnrichment) return activeEnrichment;
  activeEnrichment = runEnrichment(tmdbKey)
    .catch(() => false)
    .finally(() => {
      activeEnrichment = null;
    });
  return activeEnrichment;
}

async function runEnrichment(tmdbKey: string): Promise<boolean> {
  if (!tmdbKey) return false;
  const cache = getLocalCache();
  if (!cache) return false;
  const profile = activeProfileId();
  const nowMs = Date.now();
  const pending: Array<{ item: SimklCacheItem; target: TmdbTarget }> = [];
  for (const item of Object.values(cache.items)) {
    const target = resolveTmdbTarget(cache, item);
    if (target !== null && needsReleaseDateFetch(item, true, nowMs)) {
      pending.push({ item, target });
    }
  }
  if (pending.length === 0) return false;

  let changed = false;
  let sinceSave = 0;
  for (const { item, target } of pending) {
    // A profile switch mid-run must not write one profile's dates into another's cache.
    if (activeProfileId() !== profile) return changed;
    const date = await fetchReleaseDate(tmdbKey, target);
    if (date === undefined) {
      // Fetch failed: leave the item untouched so it retries later.
      await delay(ENRICHMENT_REQUEST_DELAY_MS);
      continue;
    }
    item.releaseDate = date;
    item.releaseDateFetchedAt = new Date().toISOString();
    changed = true;
    sinceSave += 1;
    if (sinceSave >= SAVE_BATCH_SIZE) {
      saveLocalCache(cache);
      sinceSave = 0;
    }
    await delay(ENRICHMENT_REQUEST_DELAY_MS);
  }
  if (sinceSave > 0) saveLocalCache(cache);
  return changed;
}
