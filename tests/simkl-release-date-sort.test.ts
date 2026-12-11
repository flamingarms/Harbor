// @ts-expect-error Node tests are outside the browser tsconfig.
import assert from "node:assert/strict";
// @ts-expect-error Node tests are outside the browser tsconfig.
import test from "node:test";
import {
  RELEASE_DATE_STALE_MS,
  needsReleaseDateFetch,
  releaseDateSortKey,
  resolveTmdbTarget,
} from "../src/lib/simkl/release-date";
import type { Meta } from "../src/lib/cinemeta";
import type {
  SimklCache,
  SimklCacheItem,
} from "../src/lib/simkl/activities/store";

// Fixed "now" so the staleness rules are deterministic.
const NOW = Date.parse("2026-12-10T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const iso = (ms: number): string => new Date(ms).toISOString();

function meta(overrides: Partial<Meta> = {}): Meta {
  return { id: "x", type: "movie", name: "X", ...overrides };
}

function item(overrides: Partial<SimklCacheItem> = {}): SimklCacheItem {
  return {
    simklId: 1,
    type: "movie",
    title: "X",
    year: 2023,
    status: "plantowatch",
    userRating: null,
    watchedAt: null,
    ...overrides,
  };
}

function sortMetas(metas: Meta[]): Meta[] {
  return [...metas].sort((a, b) => releaseDateSortKey(b) - releaseDateSortKey(a));
}

test("sort key: a December release sorts before a January release in the same year", () => {
  const ordered = sortMetas([
    meta({ releaseDate: "2023-01-05", releaseInfo: "2023" }),
    meta({ releaseDate: "2023-12-20", releaseInfo: "2023" }),
  ]);
  assert.equal(ordered[0].releaseDate, "2023-12-20");
  assert.equal(ordered[1].releaseDate, "2023-01-05");
});

test("sort key: a dated title sorts before a year-only title from the same year", () => {
  const ordered = sortMetas([
    meta({ releaseInfo: "2023" }),
    meta({ releaseDate: "2023-02-01", releaseInfo: "2023" }),
  ]);
  assert.equal(ordered[0].releaseDate, "2023-02-01");
  assert.equal(ordered[1].releaseDate, undefined);
});

test("sort key: a year-only title still sorts above every title from an older year", () => {
  const ordered = sortMetas([
    meta({ releaseDate: "2022-12-31", releaseInfo: "2022" }),
    meta({ releaseInfo: "2023" }),
  ]);
  assert.equal(ordered[0].releaseInfo, "2023");
  assert.equal(ordered[1].releaseDate, "2022-12-31");
});

test("sort key: a title with no year sorts last", () => {
  const ordered = sortMetas([
    meta({}),
    meta({ releaseDate: "2020-06-01", releaseInfo: "2020" }),
  ]);
  assert.equal(ordered[0].releaseDate, "2020-06-01");
  assert.equal(releaseDateSortKey(ordered[1]), 0);
});

test("sort key: future dates sort first", () => {
  const ordered = sortMetas([
    meta({ releaseDate: "2023-05-01", releaseInfo: "2023" }),
    meta({ releaseDate: "2027-03-01", releaseInfo: "2027" }),
  ]);
  assert.equal(ordered[0].releaseDate, "2027-03-01");
});

test("sort key: an invalid releaseDate falls back to the year", () => {
  assert.equal(
    releaseDateSortKey(meta({ releaseDate: "not-a-date", releaseInfo: "2023" })),
    Date.UTC(2023, 0, 1),
  );
});

test("predicate: future date with a stale check needs a fetch", () => {
  assert.equal(
    needsReleaseDateFetch(
      item({ releaseDate: "2027-03-01", releaseDateFetchedAt: iso(NOW - 8 * DAY_MS) }),
      true,
      NOW,
    ),
    true,
  );
});

test("predicate: future date with a fresh check does not need a fetch", () => {
  assert.equal(
    needsReleaseDateFetch(
      item({ releaseDate: "2027-03-01", releaseDateFetchedAt: iso(NOW - 2 * DAY_MS) }),
      true,
      NOW,
    ),
    false,
  );
});

test("predicate: future date never checked needs a fetch", () => {
  assert.equal(
    needsReleaseDateFetch(item({ releaseDate: "2027-03-01" }), true, NOW),
    true,
  );
});

test("predicate: past date verified since release is settled forever", () => {
  assert.equal(
    needsReleaseDateFetch(
      item({
        releaseDate: "2023-05-01",
        releaseDateFetchedAt: iso(Date.parse("2023-06-01T00:00:00Z")),
      }),
      true,
      NOW,
    ),
    false,
  );
});

test("predicate: past date not verified since release needs one re-check", () => {
  assert.equal(
    needsReleaseDateFetch(
      item({
        releaseDate: "2023-05-01",
        releaseDateFetchedAt: iso(Date.parse("2023-04-01T00:00:00Z")),
      }),
      true,
      NOW,
    ),
    true,
  );
});

test("predicate: past date never checked needs a fetch", () => {
  assert.equal(
    needsReleaseDateFetch(item({ releaseDate: "2023-05-01" }), true, NOW),
    true,
  );
});

test("predicate: no date and never checked needs a fetch", () => {
  assert.equal(needsReleaseDateFetch(item({ releaseDate: null }), true, NOW), true);
});

test("predicate: no date checked recently does not need a fetch", () => {
  assert.equal(
    needsReleaseDateFetch(
      item({ releaseDate: null, releaseDateFetchedAt: iso(NOW - 2 * DAY_MS) }),
      true,
      NOW,
    ),
    false,
  );
});

test("predicate: no date checked exactly one staleness period ago needs a fetch", () => {
  assert.equal(
    needsReleaseDateFetch(
      item({
        releaseDate: null,
        releaseDateFetchedAt: iso(NOW - RELEASE_DATE_STALE_MS),
      }),
      true,
      NOW,
    ),
    true,
  );
});

test("predicate: no TMDB id never needs a fetch", () => {
  assert.equal(
    needsReleaseDateFetch(
      item({ releaseDate: "2027-03-01", releaseDateFetchedAt: iso(NOW - 30 * DAY_MS) }),
      false,
      NOW,
    ),
    false,
  );
  assert.equal(needsReleaseDateFetch(item({ releaseDate: null }), false, NOW), false);
});

function cacheWithTmdb(mapping: Record<string, number>): SimklCache {
  return {
    lastSync: null,
    activities: null,
    items: {},
    imdbToSimkl: {},
    tmdbToSimkl: mapping,
    malToSimkl: {},
    kitsuToSimkl: {},
  };
}

test("resolveTmdbTarget maps movie and tv keys", () => {
  const cache = cacheWithTmdb({ "movie:123": 1, "tv:456": 2 });
  assert.deepEqual(resolveTmdbTarget(cache, item({ simklId: 1 })), {
    kind: "movie",
    id: "123",
  });
  assert.deepEqual(resolveTmdbTarget(cache, item({ simklId: 2 })), {
    kind: "tv",
    id: "456",
  });
});

test("resolveTmdbTarget returns null without a mapping", () => {
  const cache = cacheWithTmdb({ "movie:123": 1 });
  assert.equal(resolveTmdbTarget(cache, item({ simklId: 9 })), null);
});
