import axios from "axios";
import { getWatchlist } from "../services/watchlistService";
import { getProgress } from "../services/progressService";

// A banner option: { animeId, title, image } — image is the wide AniList
// banner (or a cover fallback). profileBanner === null means automatic:
// the first saved/watched title's banner.

const BANNER_QUERY = `
query ($ids: [Int], $search: String, $sort: [MediaSort], $page: Int) {
  Page(page: $page, perPage: 50) {
    media(id_in: $ids, search: $search, sort: $sort, type: ANIME, isAdult: false) {
      id
      title { romaji english }
      bannerImage
      coverImage { extraLarge large }
    }
  }
}`;

const toOption = (m) => {
  // Wide AniList banner only — portrait covers crop badly as banners,
  // and AniXo likewise only offers titles that have a real banner.
  const image = m?.bannerImage;
  if (!image) return null;
  return {
    animeId: String(m.id),
    title: m.title?.english || m.title?.romaji || "Anime",
    image,
  };
};

async function anilistBanners(variables) {
  const { data } = await axios.post(
    "https://graphql.anilist.co",
    { query: BANNER_QUERY, variables },
    { headers: { "Content-Type": "application/json", Accept: "application/json" } }
  );
  return (data?.data?.Page?.media || []).map(toOption).filter(Boolean);
}

// Banners from the user's own saved + watched titles (watchlist first,
// then recent progress), in that order — the first one is the automatic
// banner.
export async function fetchOwnBannerOptions() {
  const [watch, progress] = await Promise.allSettled([getWatchlist(), getProgress()]);
  const watchItems = watch.status === "fulfilled" ? watch.value?.watchlist || watch.value?.data || [] : [];
  const progressItems = progress.status === "fulfilled" ? progress.value?.progress || progress.value?.data || [] : [];
  const ordered = [];
  const seen = new Set();
  const coverById = new Map();
  for (const item of [...watchItems, ...progressItems]) {
    const id = parseInt(item?.animeId, 10);
    if (!Number.isFinite(id) || seen.has(id)) continue;
    seen.add(id);
    ordered.push(id);
    if (item.coverImage) coverById.set(id, { animeId: String(id), title: item.title || "Anime", image: item.coverImage });
  }
  if (!ordered.length) return [];
  try {
    // AniList caps id_in pages at 50 — fetch every chunk so all saved /
    // watched titles show (and are searchable), not just the first 50.
    const chunks = [];
    for (let i = 0; i < ordered.length; i += 50) chunks.push(ordered.slice(i, i + 50));
    const found = (await Promise.all(chunks.map((ids) => anilistBanners({ ids, page: 1 })))).flat();
    const byId = new Map(found.map((o) => [o.animeId, o]));
    return ordered.map((id) => byId.get(String(id))).filter(Boolean);
  } catch {
    return [];
  }
}

// Whole catalog library: every anime on AniList, popularity order,
 // paged 50 at a time — Load more walks the entire catalog (9,400+
 // titles in TenZora's catalog), search jumps straight to any title.
export async function fetchCatalogBanners(page = 1) {
  return anilistBanners({ sort: ["POPULARITY_DESC"], page });
}

export async function searchCatalogBanners(search) {
  const q = String(search || "").trim();
  if (!q) return [];
  return anilistBanners({ search: q, sort: ["SEARCH_MATCH"], page: 1 });
}

// Resolve what to show: chosen banner, else automatic (first own title),
// else null (gradient fallback).
export function resolveProfileBanner(profileBanner, ownOptions = []) {
  if (profileBanner?.image) return profileBanner;
  return ownOptions[0] || null;
}
