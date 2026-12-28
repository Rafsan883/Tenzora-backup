import { useEffect, useMemo, useState } from "react";
import { buildWatchOrder, edgesFromAnime, normalizeRelationType, WATCH_ORDER_RELATIONS } from "../utils/watchOrder.js";

// Deeper franchise fetch: BFS over AniList relations so opening a middle
// season still yields the full A-to-Z chain. One batched query per BFS
// round (max 16 rounds / 150 nodes — long linear franchises like Dragon
// Ball need many rounds from a middle entry), cached 7 days per
// anime id. Any failure falls back to the relations already on the anime
// object — the page never breaks because of this strip.
const ANILIST_GQL = "https://graphql.anilist.co";
const CACHE_PREFIX = "tenzora_watch_order_v2_";
const CACHE_TTL = 7 * 24 * 60 * 60 * 1000;
const MAX_ROUNDS = 16;
const MAX_NODES = 150;

const QUERY = `
query ($ids: [Int]) {
  Page(perPage: 50) {
    media(id_in: $ids, type: ANIME) {
      id idMal title { romaji english native }
      coverImage { large } bannerImage
      format type status episodes seasonYear
      startDate { year month day }
      relations {
        edges {
          relationType(version: 2)
          node {
            id idMal title { romaji english native }
            coverImage { large } bannerImage
            format type status episodes seasonYear
            startDate { year month day }
          }
        }
      }
    }
  }
}`;

function readCache(id) {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + id);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Date.now() - parsed.at > CACHE_TTL) return null;
    return parsed.edges;
  } catch { return null; }
}

function writeCache(id, edges) {
  try { localStorage.setItem(CACHE_PREFIX + id, JSON.stringify({ at: Date.now(), edges })); } catch { /* quota */ }
}

async function fetchRound(ids, signal) {
  const res = await fetch(ANILIST_GQL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query: QUERY, variables: { ids } }),
    signal,
  });
  if (!res.ok) throw new Error(`AniList ${res.status}`);
  const json = await res.json();
  return json?.data?.Page?.media || [];
}

export async function collectFranchiseEdges(anime, signal) {
  const seedEdges = edgesFromAnime(anime);
  const startId = Number(anime?.anilistId || (!anime?.isMAL ? anime?.id : null));
  if (!startId || Number.isNaN(startId)) return seedEdges;

  const cached = readCache(startId);
  if (cached) return cached;

  const edges = [...seedEdges];
  const seen = new Set([startId]);
  let frontier = [startId];
  // Seed frontier from already-known relations too
  for (const e of seedEdges) {
    const nid = Number(e.node?.id);
    if (nid && !e.node?.isMAL && !seen.has(nid)) { seen.add(nid); frontier.push(nid); }
  }

  for (let round = 0; round < MAX_ROUNDS && frontier.length && seen.size <= MAX_NODES; round++) {
    const media = await fetchRound(frontier.slice(0, 50), signal);
    const next = [];
    for (const m of media) {
      for (const edge of m.relations?.edges || []) {
        const rel = normalizeRelationType(edge.relationType);
        if (!rel || !WATCH_ORDER_RELATIONS.includes(rel)) continue;
        if (!edge.node || edge.node.type !== "ANIME") continue;
        edges.push(edge);
        const nid = Number(edge.node.id);
        if (nid && !seen.has(nid) && seen.size <= MAX_NODES) { seen.add(nid); next.push(nid); }
      }
    }
    frontier = next;
  }

  writeCache(startId, edges);
  return edges;
}

export function useWatchOrder(anime) {
  const animeId = anime?.id;
  // Instant paint from relations already present, then deepen via BFS.
  const instantChain = useMemo(
    () => (anime ? buildWatchOrder(anime, edgesFromAnime(anime)) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [animeId]
  );
  const [deep, setDeep] = useState(null);

  useEffect(() => {
    if (!anime) return;
    const controller = new AbortController();
    let cancelled = false;
    collectFranchiseEdges(anime, controller.signal)
      .then((edges) => { if (!cancelled) setDeep({ id: animeId, chain: buildWatchOrder(anime, edges) }); })
      .catch(() => { /* keep instant-paint chain */ });
    return () => { cancelled = true; controller.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animeId]);

  return deep && deep.id === animeId && deep.chain.length >= instantChain.length ? deep.chain : instantChain;
}
