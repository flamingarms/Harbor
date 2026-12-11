import type { Meta } from "../cinemeta";
import { releaseYear } from "../release-info";
import type { SimklCache, SimklCacheItem } from "./activities/store";

/**
 * How long a fetched release date stays trusted before it is re-checked.
 * Future dates move (delays, schedule changes) and dateless titles may gain
 * one, so both are re-fetched on this cadence; a date solidly in the past is
 * settled and never re-fetched once verified since release.
 */
export const RELEASE_DATE_STALE_MS = 7 * 24 * 60 * 60 * 1000;

export type TmdbTarget = { kind: "movie" | "tv"; id: string };

/**
 * Resolve a Simkl cache item to its TMDB target. `tmdbToSimkl` keys are
 * "movie:<id>" / "tv:<id>" (see indexItem in activities/store.ts); anime is
 * keyed as tv, matching cacheItemToMeta.
 */
export function resolveTmdbTarget(
  cache: SimklCache,
  item: SimklCacheItem,
): TmdbTarget | null {
  for (const key of Object.keys(cache.tmdbToSimkl)) {
    if (cache.tmdbToSimkl[key] !== item.simklId) continue;
    const [kind, id] = key.split(":");
    if ((kind === "movie" || kind === "tv") && id) return { kind, id };
  }
  return null;
}

function parseMs(value: string | null | undefined): number {
  if (!value) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * Whether this item's release date should be (re-)fetched from TMDB.
 * `hasTmdbId` is whether a TMDB target could be resolved for it; without one
 * there is nothing to fetch. `nowMs` is injected so the rules stay testable.
 *
 * - No date yet: fetch when never checked, or when the last check is stale
 *   (TBA titles retry on the slow cadence, not every sync).
 * - Date in the future: fetch when the last check is stale (dates move).
 * - Date in the past: fetch once when it has not been verified since the
 *   release date (catches a last-minute delay); settled forever afterwards.
 */
export function needsReleaseDateFetch(
  item: SimklCacheItem,
  hasTmdbId: boolean,
  nowMs: number,
): boolean {
  if (!hasTmdbId) return false;
  const fetchedAtMs = parseMs(item.releaseDateFetchedAt);
  const fetchedAtValid = Number.isFinite(fetchedAtMs);
  const releaseMs = parseMs(item.releaseDate);
  if (!Number.isFinite(releaseMs)) {
    return !fetchedAtValid || nowMs - fetchedAtMs >= RELEASE_DATE_STALE_MS;
  }
  if (releaseMs > nowMs) {
    return !fetchedAtValid || nowMs - fetchedAtMs >= RELEASE_DATE_STALE_MS;
  }
  return !fetchedAtValid || fetchedAtMs < releaseMs;
}

/**
 * Sort key for the Library "Year" sort, newest first. A known full date
 * sorts by that date; a year-only title sorts as January 1st of its year, so
 * it lands after every dated title from the same year and before the next
 * year's titles; a title with no year at all sorts last.
 */
export function releaseDateSortKey(meta: Meta): number {
  const dated = parseMs(meta.releaseDate);
  if (Number.isFinite(dated)) return dated;
  const year = releaseYear(meta.releaseInfo);
  if (Number.isFinite(year)) return Date.UTC(year, 0, 1);
  return 0;
}
