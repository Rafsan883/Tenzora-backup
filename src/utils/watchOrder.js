// Watch Order chain builder — pure, testable, no network.
// Builds the full franchise chain (seasons + movies/OVA/specials) in
// release order from AniList-style relation edges. Also accepts
// Jikan/MAL-shaped edges (relation names like "Alternative version",
// formats like "TV Special", MAL ids) because the metadata adapter can
// hand the page a Jikan- or Kitsu-sourced anime object.

export const WATCH_ORDER_FORMATS = ["TV", "TV_SHORT", "MOVIE", "SPECIAL", "OVA", "ONA"];
export const WATCH_ORDER_RELATIONS = [
  "PREQUEL", "SEQUEL", "PARENT", "SIDE_STORY", "ALTERNATIVE",
  "SPIN_OFF", "SUMMARY", "COMPILATION",
];
const CORE = new Set(["PREQUEL", "SEQUEL", "PARENT", "CURRENT"]);
const FORMAT_RANK = { TV: 0, TV_SHORT: 1, ONA: 2, MOVIE: 3, OVA: 4, SPECIAL: 5 };

// Jikan relation names (uppercased, spaces/hyphens -> _) that do not
// match AniList names.
const RELATION_ALIASES = {
  ALTERNATIVE_VERSION: "ALTERNATIVE",
  ALTERNATIVE_SETTING: "ALTERNATIVE",
  PARENT_STORY: "PARENT",
  FULL_STORY: "COMPILATION",
};

export function normalizeRelationType(t) {
  if (!t) return null;
  const norm = String(t).toUpperCase().replace(/[\s-]+/g, "_");
  return RELATION_ALIASES[norm] || norm;
}

export function normalizeFormat(f) {
  if (!f) return null;
  const norm = String(f).toUpperCase().replace(/[\s-]+/g, "_");
  return norm === "TV_SPECIAL" ? "SPECIAL" : norm;
}

export function isWatchOrderEdge(edge) {
  const rel = normalizeRelationType(edge?.relationType);
  return !!rel && WATCH_ORDER_RELATIONS.includes(rel) && !!edge?.node && edge.node.id != null
    && (!edge.node.type || edge.node.type === "ANIME");
}

/** Stable identity key for a node: AniList id when known, else MAL id. */
export function nodeKey(node) {
  if (!node || node.id == null) return null;
  const al = !node.isMAL ? Number(node.id) : (node.anilistId != null ? Number(node.anilistId) : null);
  if (al) return `al:${al}`;
  const mal = node.idMal != null ? Number(node.idMal) : Number(node.id);
  return mal ? `mal:${mal}` : null;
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
  const mal = (x) => (x.idMal != null ? Number(x.idMal) : (x.isMAL && x.id != null ? Number(x.id) : null));
  if (mal(a) != null && mal(a) === mal(b)) return true;
  if (a.isMAL || b.isMAL) return false; // MAL id must not match an AniList id
  return ids(a).some((v) => ids(b).includes(v));
}

/** Merge the richest fields of `node` into `existing` (same entry). */
function mergeNode(existing, node) {
  if (!existing.coverImage?.large && node.coverImage?.large) existing.coverImage = node.coverImage;
  if (!existing.bannerImage && node.bannerImage) existing.bannerImage = node.bannerImage;
  if (existing.episodes == null && node.episodes != null) existing.episodes = node.episodes;
  if (!existing.startDate?.year && node.startDate?.year) existing.startDate = node.startDate;
  if (!existing.seasonYear && node.seasonYear) existing.seasonYear = node.seasonYear;
  if (!existing.status && node.status) existing.status = node.status;
  else if (existing.status === "NOT_YET_RELEASED" && node.status && node.status !== "NOT_YET_RELEASED") existing.status = node.status;
  if (!titleOf(existing) && titleOf(node)) existing.title = node.title;
  if (existing.idMal == null && node.idMal != null) existing.idMal = node.idMal;
  if (existing.anilistId == null && node.anilistId != null) existing.anilistId = node.anilistId;
  // Prefer the AniList identity (watch links are AniList-id based) and
  // AniList format over a Jikan/MAL copy of the same entry.
  if (existing.isMAL && !node.isMAL && node.id != null) {
    existing.id = node.id;
    existing.isMAL = false;
    if (node.format) existing.format = normalizeFormat(node.format) || existing.format;
  }
  return existing;
}

/** Dedupe edges by relation + entry identity, keeping the richest node. */
export function dedupeEdges(edges) {
  const byKey = new Map();
  for (const edge of edges || []) {
    if (!edge?.node || edge.node.id == null) continue;
    const key = `${normalizeRelationType(edge.relationType) || "?"}|${nodeKey(edge.node)}`;
    const existing = byKey.get(key);
    if (existing) mergeNode(existing.node, edge.node);
    else byKey.set(key, { relationType: edge.relationType, node: { ...edge.node } });
  }
  return [...byKey.values()];
}

/**
 * @param {object} current  the anime being viewed (AniList-shaped)
 * @param {Array<{relationType:string,node:object}>} edges  collected relation edges (any depth)
 * @returns {Array} ordered chain items with isActive/isUpcoming/order fields.
 *                  Empty when there is no chain beyond the current entry.
 */
export function buildWatchOrder(current, edges) {
  if (!current || current.id == null) return [];
  const items = [];
  const byAl = new Map();
  const byMal = new Map();

  const add = (node, relationType) => {
    if (!node || node.id == null) return;
    if (node.type && node.type !== "ANIME") return;
    const format = normalizeFormat(node.format);
    if (format && !WATCH_ORDER_FORMATS.includes(format)) return;
    const alId = !node.isMAL ? Number(node.id) : (node.anilistId != null ? Number(node.anilistId) : null);
    const malId = node.idMal != null ? Number(node.idMal) : (node.isMAL ? Number(node.id) : null);
    // Same entry may arrive as a MAL copy (Jikan seed) and an AniList
    // copy (BFS) — merge instead of showing duplicate cards.
    const existing = (alId && byAl.get(alId)) || (malId && byMal.get(malId)) || null;
    if (existing) {
      mergeNode(existing, node);
      if (!CORE.has(existing.relationToMain) && CORE.has(relationType)) existing.relationToMain = relationType;
      if (alId && !byAl.has(alId)) byAl.set(alId, existing);
      if (malId && !byMal.has(malId)) byMal.set(malId, existing);
      return;
    }
    const item = { ...node, format: format || "TV", relationToMain: relationType || null };
    items.push(item);
    if (alId) byAl.set(alId, item);
    if (malId) byMal.set(malId, item);
  };

  add(current, "CURRENT");
  for (const edge of edges || []) {
    const rel = normalizeRelationType(edge?.relationType);
    if (!rel || !WATCH_ORDER_RELATIONS.includes(rel)) continue;
    add(edge.node, rel);
  }

  let chain = items.map((item) => ({ ...item, isActive: sameEntry(item, current) }));
  if (!chain.some((i) => i.isActive)) return [];
  let currentKept = false;
  chain = chain.filter((i) => {
    if (!i.isActive) return true;
    if (currentKept) return false;
    currentKept = true;
    return true;
  });

  if (chain.length < 2) return [];

  chain.sort((a, b) => {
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

  return chain.map((item, i) => ({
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
