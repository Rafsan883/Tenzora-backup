// Watch Order chain builder — pure, testable, no network.
// Builds the full franchise chain (seasons + movies/OVA/specials) in
// release order from AniList-style relation edges.

export const WATCH_ORDER_FORMATS = ["TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA"];
export const WATCH_ORDER_RELATIONS = [
  "PREQUEL", "SEQUEL", "PARENT", "SIDE_STORY", "ALTERNATIVE",
  "SPIN_OFF", "SUMMARY", "COMPILATION",
];
const CORE = new Set(["PREQUEL", "SEQUEL", "PARENT", "CURRENT"]);
const FORMAT_RANK = { TV: 0, TV_SHORT: 1, ONA: 2, MOVIE: 3, OVA: 4, SPECIAL: 5 };

export function normalizeRelationType(t) {
  if (!t) return null;
  return String(t).toUpperCase().replace(/[\s-]+/g, "_");
}

function titleOf(node) {
  const t = node?.title;
  if (!t) return "";
  if (typeof t === "string") return t;
  return t.english || t.romaji || t.native || t.userPreferred || "";
}

function dateKey(node) {
  const d = node?.startDate;
  const year = d?.year || node?.seasonYear || null;
  if (!year) return null;
  return [year, d?.month || 6, d?.day || 15];
}

export function isUpcoming(node) {
  return node?.status === "NOT_YET_RELEASED";
}

function sameEntry(a, b) {
  if (!a || !b) return false;
  const ids = (x) => [x.id, x.anilistId].filter((v) => v != null).map(Number);
  const mal = (x) => (x.idMal != null ? Number(x.idMal) : null);
  if (ids(a).some((v) => ids(b).includes(v))) return true;
  // MAL-only entries: id holds the MAL id
  if ((a.isMAL || b.isMAL) && mal(a) != null && mal(a) === mal(b)) return true;
  if (a.isMAL && b.isMAL && Number(a.id) === Number(b.id)) return true;
  return false;
}

/**
 * @param {object} current  the anime being viewed (AniList-shaped)
 * @param {Array<{relationType:string,node:object}>} edges  collected relation edges (any depth)
 * @returns {Array} ordered chain items with isActive/isUpcoming/order fields.
 *                  Empty when there is no chain beyond the current entry.
 */
export function buildWatchOrder(current, edges) {
  if (!current || current.id == null) return [];
  const byKey = new Map();

  const add = (node, relationType) => {
    if (!node || node.id == null) return;
    if (node.type && node.type !== "ANIME") return;
    const format = node.format ? String(node.format).toUpperCase() : null;
    if (format && !WATCH_ORDER_FORMATS.includes(format)) return;
    const key = `${node.isMAL ? "mal" : "al"}:${node.id}`;
    const existing = byKey.get(key);
    if (existing) {
      // Keep the richest copy + strongest relation
      if (!existing.coverImage?.large && node.coverImage?.large) existing.coverImage = node.coverImage;
      if (!existing.bannerImage && node.bannerImage) existing.bannerImage = node.bannerImage;
      if (existing.episodes == null && node.episodes != null) existing.episodes = node.episodes;
      if (!existing.startDate?.year && node.startDate?.year) existing.startDate = node.startDate;
      if (!existing.seasonYear && node.seasonYear) existing.seasonYear = node.seasonYear;
      if (!existing.status && node.status) existing.status = node.status;
      if (!CORE.has(existing.relationToMain) && CORE.has(relationType)) existing.relationToMain = relationType;
      return;
    }
    byKey.set(key, { ...node, format: format || "TV", relationToMain: relationType || null });
  };

  add(current, "CURRENT");
  for (const edge of edges || []) {
    const rel = normalizeRelationType(edge?.relationType);
    if (!rel || !WATCH_ORDER_RELATIONS.includes(rel)) continue;
    add(edge.node, rel);
  }

  let items = [...byKey.values()];
  // Mark current (handles AniList/MAL id mismatch)
  items = items.map((item) => ({ ...item, isActive: sameEntry(item, current) }));
  // Dedupe cross-id duplicates of the current entry
  const seenCurrent = items.some((i) => i.isActive);
  if (!seenCurrent) return [];
  let currentKept = false;
  items = items.filter((i) => {
    if (!i.isActive) return true;
    if (currentKept) return false;
    currentKept = true;
    return true;
  });

  if (items.length < 2) return [];

  items.sort((a, b) => {
    const upA = isUpcoming(a) ? 1 : 0;
    const upB = isUpcoming(b) ? 1 : 0;
    if (upA !== upB) return upA - upB;
    const da = dateKey(a);
    const db = dateKey(b);
    if (da && db) {
      for (let i = 0; i < 3; i++) if (da[i] !== db[i]) return da[i] - db[i];
    } else if (da && !db) return -1;
    else if (!da && db) return 1;
    else {
      // No dates: prequels before current, sequels after
      const rank = (x) => x.isActive ? 1 : x.relationToMain === "PREQUEL" || x.relationToMain === "PARENT" ? 0 : 2;
      if (rank(a) !== rank(b)) return rank(a) - rank(b);
    }
    const coreA = CORE.has(a.relationToMain) ? 0 : 1;
    const coreB = CORE.has(b.relationToMain) ? 0 : 1;
    if (coreA !== coreB) return coreA - coreB;
    const fA = FORMAT_RANK[a.format] ?? 9;
    const fB = FORMAT_RANK[b.format] ?? 9;
    if (fA !== fB) return fA - fB;
    return titleOf(a).localeCompare(titleOf(b)) || Number(a.id) - Number(b.id);
  });

  return items.map((item, i) => ({
    ...item,
    order: i + 1,
    isUpcoming: isUpcoming(item),
    relationToMain: item.isActive ? "CURRENT" : item.relationToMain,
  }));
}

/** Extract edges from an anime object's relations (already-flattened shape). */
export function edgesFromAnime(anime) {
  return (anime?.relations?.edges || []).filter((e) => e?.node);
}
