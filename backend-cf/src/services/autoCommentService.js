import crypto from 'node:crypto';
import { isOldAiBotUser } from '../data/botRenameMap.js';

export { isOldAiBotUser };

export const DEFAULT_DEMO_USERNAMES = '__flagged__';
const FALLBACK_CANDIDATES = [
  { animeId: '21', title: 'ONE PIECE', episodeNumber: 1, episodeTitle: "I'm Luffy! The Man Who's Gonna Be King of the Pirates!", genres: ['Action', 'Adventure', 'Fantasy'], description: 'Luffy sets out to become King of the Pirates.' },
  { animeId: '38000', title: 'Demon Slayer: Kimetsu no Yaiba', episodeNumber: 1, episodeTitle: 'Cruelty', genres: ['Action', 'Drama', 'Supernatural'] },
  { animeId: '40748', title: 'Jujutsu Kaisen', episodeNumber: 1, episodeTitle: 'Ryomen Sukuna', genres: ['Action', 'Drama', 'Supernatural'] },
  { animeId: '1535', title: 'Death Note', episodeNumber: 1, episodeTitle: 'Rebirth', genres: ['Mystery', 'Psychological', 'Supernatural'] },
  { animeId: '52991', title: 'Solo Leveling', episodeNumber: 1, episodeTitle: "I'm Used to It", genres: ['Action', 'Adventure', 'Fantasy'] },
];

let running = false;

export function timingSafeSecretEqual(provided, expected) {
  if (!provided || !expected) return false;
  const a = crypto.createHash('sha256').update(String(provided)).digest();
  const b = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(a, b);
}

export function parseAutoCommentConfig(env = process.env) {
  // Request-body config is deliberately ignored: account pool, per-run and
  // skip probability come only from Cloudflare env vars, so a leaked/guessed
  // secret cannot be used to impersonate arbitrary named accounts.
  const perRunRaw = Number.parseInt(env.AUTO_COMMENTS_PER_RUN, 10);
  const intervalRaw = Number.parseInt(env.AUTO_COMMENT_MIN_INTERVAL_MINUTES, 10);
  const num = (value, fallback, min, max) => { const n = Number(value); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };
  const usernamesInput = env.AUTO_COMMENT_DEMO_USERNAMES;
  const flaggedOnly = usernamesInput === undefined || usernamesInput === null || String(usernamesInput).trim() === ''
    || String(usernamesInput).trim() === '__flagged__';
  const usernames = flaggedOnly ? [] : String(usernamesInput)
    .split(',').map((v) => v.trim()).filter((v) => /^[a-zA-Z0-9_-]{3,32}$/.test(v))
    .filter((v, i, all) => all.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i)
    .slice(0, 50);
  // Extra account creation is controlled only by the Cloudflare env var,
  // never by request body config.
  const extraUsernames = String(env.AUTO_COMMENT_EXTRA_USERNAMES ?? '')
    .split(',').map((v) => v.trim()).filter((v) => /^[a-zA-Z0-9_-]{3,32}$/.test(v))
    .filter((v, i, all) => all.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i)
    .slice(0, 1000);
  return {
    extraUsernames,
    enabled: String(env.AUTO_COMMENTS_ENABLED || '').trim().toLowerCase() === 'true',
    secret: env.AUTO_COMMENT_SECRET || '',
    mode: String(env.AUTO_COMMENT_USER_MODE ?? 'demo_pool').trim().toLowerCase(),
    perRun: Number.isFinite(perRunRaw) ? Math.min(5, Math.max(1, perRunRaw)) : 1,
    minIntervalMinutes: Number.isFinite(intervalRaw) ? Math.min(1440, Math.max(0, intervalRaw)) : 29,
    maxIntervalMinutes: Math.max(Number.isFinite(intervalRaw) ? Math.min(1440, Math.max(0, intervalRaw)) : 29, num(env.AUTO_COMMENT_MAX_INTERVAL_MINUTES, 35, 0, 1440)),
    skipProbability: num(env.AUTO_COMMENT_SKIP_PROBABILITY, 0, 0, 0.95),
    accountCooldownMinutes: num(env.AUTO_COMMENT_ACCOUNT_COOLDOWN_MINUTES, 360, 0, 10080),
    episodeCooldownMinutes: num(env.AUTO_COMMENT_EPISODE_COOLDOWN_MINUTES, 1440, 0, 43200),
    perEpisodeCap: Math.round(num(env.AUTO_COMMENT_PER_EPISODE_CAP, 3, 1, 20)),
    language: 'en', // enforced regardless of AUTO_COMMENT_LANGUAGE
    emojiRate: num(env.AUTO_COMMENT_EMOJI_RATE, 0.35, 0, 1),
    poolWeights: {
      // Most Viewed Day/Week/Month (home KV) is the priority pool: with
      // live legacy weights (0.45/0.20/0.15/0.20) this default gives it
      // ~50% of picks; the rest still cover trending/top/recent/long-tail.
      most_viewed: num(env.AUTO_COMMENT_POOL_MOST_VIEWED, 1, 0, 5),
      trending: num(env.AUTO_COMMENT_POOL_TRENDING, 0.45, 0, 1),
      top: num(env.AUTO_COMMENT_POOL_TOP, 0.20, 0, 1),
      recent: num(env.AUTO_COMMENT_POOL_RECENT, 0.15, 0, 1),
      long_tail: num(env.AUTO_COMMENT_POOL_LONG_TAIL, 0.20, 0, 1),
    },
    actionWeights: {
      comment: num(env.AUTO_COMMENT_WEIGHT_COMMENT, 0.62, 0, 1),
      question: num(env.AUTO_COMMENT_WEIGHT_QUESTION, 0.13, 0, 1),
      reply: num(env.AUTO_COMMENT_WEIGHT_REPLY, 0.15, 0, 1),
      like: num(env.AUTO_COMMENT_WEIGHT_LIKE, 0.10, 0, 1),
    },
    usernames,
    flaggedOnly,
    // Safe default is empty: no instant broadcast. MongoDB remains the sync
    // source for Home/episode/profile. Only set a real tenzora-comment Worker
    // endpoint (with the same secret) if that endpoint is added later.
    includeOldAiBots: String(env.AUTO_COMMENT_INCLUDE_OLD_AI_BOTS || '').trim().toLowerCase() === 'true',
    // Demo auto-comments older than this are auto-deleted (daily cleanup).
    // 0 disables retention cleanup. Real user comments are never touched.
    retentionDays: Math.round(num(env.AUTO_COMMENT_RETENTION_DAYS, 365, 0, 3650)),
    commentServiceUrl: String(env.AUTO_COMMENT_COMMENT_SERVICE_URL || '').trim().replace(/\/+$/, ''),
  };
}

const clean = (value, max = 240) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '')
  .replace(/<[^>]*>/g, ' ').replace(/\$\{[^}]*\}/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const genreList = (genres) => (Array.isArray(genres) ? genres.filter((g) => typeof g === 'string')
  : typeof genres === 'string' ? [genres] : []);
// English-only rule: Latin script (including accented proper names), digits,
// punctuation and emoji are allowed. Bengali/Devanagari/Arabic/Cyrillic/CJK/
// kana/hangul etc. are rejected, so non-English catalog text is never quoted.
const NON_ENGLISH_SCRIPT = /(?!\p{Script=Latin})\p{L}/u;
export function isEnglishOnlyText(value) { return !NON_ENGLISH_SCRIPT.test(String(value || '')); }
const englishOnly = (value, max = 240) => { const text = clean(value, max); return isEnglishOnlyText(text) ? text : ''; };
const pick = (items, random) => items[Math.min(items.length - 1, Math.floor(random() * items.length))];
export const EMOJI_BANK = {
  funny: ['😂','🤣','😆','😹','💀','☠️','😅','🤭','🫠','😭'],
  happy: ['😊','😄','😁','🥳','🎉','✨','🌟','🙌','👏','😌'],
  love: ['❤️','💖','💕','🥰','😍','💗','🫶','💘','😻','🌸'],
  shock: ['😱','😳','🤯','😲','🫢','👀','😮','🙀','⚡','❗'],
  sad: ['😢','😭','🥺','💔','😞','🥹','😿','🫂','🌧️','😔'],
  angry: ['😤','😠','🤬','👿','🔥','💢','😡','🗯️','⚔️','👊'],
  scared: ['😨','😰','👻','🫣','😬','🌑','🦇','😖','🥶','👁️'],
  thinking: ['🤔','🧐','💭','❓','🤨','👀','📝','🔍','🧠','🤷'],
  hype: ['🔥','🚀','💯','⚡','🏆','👑','💪','🎯','🌋','🗡️'],
  cool: ['😎','🆒','🧊','😏','🕶️','✨','👌','🤙','💎','🌙'],
  sleepy: ['😴','🥱','🌙','💤','🛌','😪','☕','🌌','🫩','😑'],
  celebration: ['🎉','🥳','👏','🙌','🎊','🏅','🍾','🎆','💐','🪩'],
  heart: ['❤️','🧡','💛','💚','💙','💜','🖤','🤍','💖','💝'],
  skull: ['💀','☠️','🪦','👻','😵','🫥','⚰️','😶‍🌫️','🖤','🌑'],
  eyes: ['👀','👁️','🫣','🔍','🧐','😳','🤨','👁️‍🗨️','🕵️','📺'],
  watching: ['🍿','📺','🎬','👀','🍿','🎞️','📽️','🛋️','🎧','🍜'],
  action: ['⚔️','💥','🔥','🥊','🗡️','🏹','⚡','🛡️','💣','🌪️'],
  romance: ['💕','🌸','🥰','💌','😍','💖','🫶','🌹','💋','✨'],
  mystery: ['🔍','🕵️','🤔','👀','🌑','🧩','❓','🗝️','📜','🕯️'],
  adventure: ['🗺️','🧭','⛵','🏝️','🌊','🧳','🏕️','🔥','✨','🚀'],
};
export function emojiCategoryFor(candidate = {}, actionType = 'comment', text = '') {
  const genres = genreList(candidate?.genres).join(' ').toLowerCase();
  const lower = String(text).toLowerCase();
  if (actionType === 'question') return 'thinking';
  if (/funny|laugh|lol|comedy/.test(lower) || genres.includes('comedy')) return 'funny';
  if (/sad|cry|emotional|heartbreak/.test(lower) || genres.includes('drama')) return 'sad';
  if (/scary|horror|terrifying/.test(lower) || genres.includes('horror') || genres.includes('thriller')) return 'scared';
  if (/love|romance|couple|ship/.test(lower) || genres.includes('romance')) return 'romance';
  if (/mystery|secret|clue|who/.test(lower) || genres.includes('mystery') || genres.includes('psychological')) return 'mystery';
  if (/fight|battle|power|hype|insane|peak/.test(lower) || genres.includes('action')) return 'hype';
  if (genres.includes('adventure') || genres.includes('fantasy')) return 'adventure';
  if (/wait|next episode|ending|cliff/.test(lower)) return 'eyes';
  return 'happy';
}
export function selectContextualEmoji(candidate, actionType, text, random = Math.random, recentEmojis = []) {
  const category = emojiCategoryFor(candidate, actionType, text);
  const pool = EMOJI_BANK[category].filter((emoji) => !recentEmojis.includes(emoji));
  return pick(pool.length ? pool : EMOJI_BANK[category], random);
}
function humanize(text, candidate, actionType, random, { emojiRate = 0.35, recentEmojis = [] } = {}) {
  let out = String(text).trim();
  // Mild slang/punctuation variation; questions keep a question mark.
  if (actionType !== 'question') {
    const roll = random();
    if (roll < 0.08) out = out.replace(/\.?$/, '!!');
    else if (roll < 0.16) out = out.replace(/\.?$/, '!');
    else if (roll < 0.22) out = out.replace(/\.?$/, '...');
    else if (roll < 0.28) out = out.replace(/\.$/, '');
    else if (roll < 0.40 && !/[.!…]$/.test(out)) out += '.';
    if (random() < 0.03) out = out.replace(/[.!]+$/, ' ngl.');
    else if (random() < 0.03) out = `ngl, ${out}`;
    else if (random() < 0.03) out += ' lol';
  } else if (random() < 0.12) out = out.replace(/\?$/, '?!');
  if (random() < emojiRate) {
    out += ` ${selectContextualEmoji(candidate, actionType, out, random, recentEmojis)}`;
    if (random() < 0.08) out += selectContextualEmoji(candidate, actionType, out, random, [...recentEmojis, out.slice(-2)]);
  }
  return clean(out, 500);
}

function descriptionClause(candidate) {
  // Prefer the EPISODE description (episode-specific). The anime synopsis
  // describes the whole show, so quoting it as if it were this episode
  // reads bot-like and can mislead; it is only used framed as premise.
  const epText = englishOnly(candidate?.episodeDescription, 320);
  const text = epText || englishOnly(candidate?.description, 320);
  if (!text) return { clause: '', episodeSpecific: false };
  const raw = text.split(/(?<=[.!?])\s+/)[0];
  const sentence = raw.replace(/[.!?]+$/, '');
  // Only use a complete, short, declarative sentence. A truncated or
  // question-form synopsis fragment reads bot-like and ungrammatical;
  // other templates cover those candidates instead.
  if (sentence.length < 35 || sentence.length > 110 || raw.trim().endsWith('?')
    || /^(what|how|why|when|who|will|can)\b/i.test(sentence)) {
    return { clause: '', episodeSpecific: false };
  }
  return { clause: sentence, episodeSpecific: Boolean(epText) };
}

export function generateEpisodeComment(candidate = {}, username, random = Math.random, actionType = 'comment', options = {}) {
  candidate = candidate && typeof candidate === 'object' ? candidate : {};
  const title = englishOnly(candidate.title, 120) || 'this anime';
  const ep = Math.max(1, Math.floor(Number(candidate.episodeNumber)) || 1);
  const episodeTitle = englishOnly(candidate.episodeTitle, 140);
  const genres = genreList(candidate.genres).map((g) => englishOnly(g, 40)).filter(Boolean).slice(0, 2);
  const { clause, episodeSpecific } = descriptionClause(candidate);
  const premiere = ep === 1;
  const airTime = candidate.airDate ? new Date(candidate.airDate).getTime() : 0;
  const latest = candidate.isLatest !== false && airTime > 0 && Date.now() - airTime < 21 * 86400000 && airTime <= Date.now() + 86400000;
  const templates = [];

  // Humans commenting on an episode page rarely repeat the full title +
  // episode number every time, so mix title-less and titled phrasings.
  if (clause && episodeSpecific) {
    templates.push(
      `that part — ${clause} — yeah, that stuck with me`,
      `okay this bit was actually really well done: ${clause}`,
      `wasn't expecting this: ${clause}. caught me off guard`,
      `${title} ep ${ep} — ${clause}. that's the part everyone will be talking about`,
    );
  } else if (clause) {
    templates.push(
      `the premise still hooks me every time — ${clause}. ep ${ep} reminded me why I started this`,
      `ep ${ep} in and the setup still hasn't gotten old for me`,
    );
  }
  if (episodeTitle && !/^(episode|ep)\s*\d+$/i.test(episodeTitle)) {
    templates.push(
      `"${episodeTitle}" is a perfect title for this one honestly`,
      `that title though — "${episodeTitle}" — fits ep ${ep} so well`,
      `ep ${ep} really lived up to being called "${episodeTitle}"`,
    );
  }
  if (genres.length) {
    templates.push(
      `this is exactly the kind of ${genres[0].toLowerCase()} episode I signed up for`,
      genres.length > 1
        ? `the ${genres[0].toLowerCase()} + ${genres[1].toLowerCase()} combo in this ep just works for me`
        : `good ${genres[0].toLowerCase()} ep, no complaints from me`,
    );
  }
  if (premiere) {
    templates.push(
      `first episode and I'm already hooked, that almost never happens for me`,
      `solid first ep. gives you just enough to want ep 2 right away`,
      `started ${title} on a whim and ep 1 sold me`,
    );
  } else if (latest) {
    templates.push(
      `just finished ep ${ep}, need the next one already`,
      `caught up at last. ep ${ep} was worth the wait`,
      `weekly wait is gonna hurt after this one`,
    );
  }
  templates.push(
    `ep ${ep} flew by, didn't even check the time once`,
    `this one was better than I expected going in`,
    `rewatching this ep later for sure`,
    `${title} ep ${ep} was a good one, pacing felt just right`,
    `okay that was actually a really solid episode`,
    `finished ep ${ep} and just sat there for a second lol`,
  );

  if (actionType === 'question') {
    const questions = [
      `anyone else watching this weekly or are you all bingeing it?`,
      `how did ep ${ep} land for everyone else? worked for me`,
      episodeTitle ? `was "${episodeTitle}" the right title for this ep or nah?` : `what did everyone think of ep ${ep}?`,
      genres.length ? `is the ${genres[0].toLowerCase()} side of this show working for you guys?` : `are you caught up or watching at your own pace?`,
      `am I the only one who liked this ep more than the last one?`,
    ];
    templates.length = 0; templates.push(...questions);
  }
  let comment = pick(templates, random);
  const voice = String(username || '').toLowerCase();
  if (voice.includes('otaku') && actionType !== 'question' && random() < 0.2) comment = comment.replace(/\.$/, ' fr.');
  comment = humanize(comment, candidate, actionType, random, options);
  return isEnglishOnlyText(comment) ? comment : `ep ${ep} was a strong watch, curious where it goes next.`;
}

export function generateAutoReply(parent, candidate, username, random = Math.random, options = {}) {
  const title = englishOnly(candidate?.title || parent?.autoComment?.animeTitle, 120) || 'this anime';
  const ep = Math.max(1, Math.floor(Number(candidate?.episodeNumber || parent?.episodeNumber)) || 1);
  const parentText = englishOnly(parent?.content, 180);
  const templates = [
    `fr, same here`,
    `yeah ep ${ep} hit the same way for me`,
    `hard agree with this`,
    parentText ? `this is exactly what I was thinking too` : `good point honestly`,
    `right?? need the next ep already`,
    `couldn't have said it better`,
  ];
  let reply = humanize(pick(templates, random), candidate || {}, 'reply', random, options);
  return isEnglishOnlyText(reply) ? reply : `yeah, ep ${ep} worked for me too.`;
}

export function chooseCandidatePool(config, random = Math.random, availablePools = null) {
  const weights = { ...config.poolWeights };
  if (availablePools) for (const pool of Object.keys(weights)) if (!availablePools.has(pool)) weights[pool] = 0;
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0);
  if (!total) return 'long_tail';
  let roll = random() * total;
  for (const pool of ['most_viewed', 'trending', 'top', 'recent', 'long_tail']) { roll -= weights[pool]; if (roll < 0) return pool; }
  return 'long_tail';
}

export function chooseAutoCommentAction(config, random = Math.random, { canReply = false, canLike = false } = {}) {
  const weights = { ...config.actionWeights };
  if (!canReply) { weights.comment += weights.reply; weights.reply = 0; }
  if (!canLike) { weights.comment += weights.like; weights.like = 0; }
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0) || 1;
  let roll = random() * total;
  for (const action of ['comment', 'question', 'reply', 'like']) {
    roll -= weights[action];
    if (roll < 0) return action;
  }
  return 'comment';
}

export function isVerifiedDemoUser(user, { includeOldAiBots = false } = {}) {
  if (!user) return false;
  if (!includeOldAiBots && isOldAiBotUser(user)) return false;
  const email = String(user.email || '').toLowerCase();
  return user.isDemoAccount === true
    || (user.isBot === true && email.endsWith('@tenzora-demo.invalid'));
}

async function defaultDeps() {
  const [{ default: User }, { default: RealtimeComment }, { default: SeoCatalogEntry }, { default: AutoCommentState }, { default: Progress }, { awardCommentMana }, { getCfBindings }] = await Promise.all([
    import('../models/User.js'),
    import('../models/RealtimeComment.js'),
    import('../models/SeoCatalogEntry.js'),
    import('../models/AutoCommentState.js'),
    import('../models/Progress.js'),
    import('./manaService.js'),
    import('../utils/cfBindings.js'),
  ]);
  const bindings = getCfBindings();
  return { User, RealtimeComment, SeoCatalogEntry, AutoCommentState, Progress, awardCommentMana, D1: bindings.DB, KV: bindings.ANIKO_CACHE, fetchImpl: globalThis.fetch };
}

function catalogCandidate(entry, now) {
  const animeId = String(entry?.providerIds?.anilist || '');
  if (!animeId) return null;
  const episodes = (entry.episodes || []).filter((e) => e?.available !== false && Number(e.number) > 0)
    .sort((a, b) => Number(b.number) - Number(a.number));
  const aired = episodes.filter((e) => !e.airDate || new Date(e.airDate) <= now);
  const episode = aired[0] || episodes[0];
  if (!episode) return null;
  return {
    animeId,
    title: entry.titles?.english || entry.titles?.canonical || entry.titles?.romaji || `Anime ${animeId}`,
    episodeNumber: Number(episode.number),
    episodeTitle: episode.title || '',
    episodeDescription: episode.description || '',
    description: entry.description || '',
    genres: entry.genres || [],
    airDate: episode.airDate || entry.lastEpisodeUpdatedAt || null,
    isLatest: true,
    coverImage: entry.image || undefined,
    source: 'catalog',
  };
}

function parseD1Genres(raw) {
  if (Array.isArray(raw)) return raw.filter((g) => typeof g === 'string');
  try { const parsed = JSON.parse(raw || '[]'); return Array.isArray(parsed) ? parsed.filter((g) => typeof g === 'string') : []; }
  catch { return []; }
}

/**
 * Candidate episodes from the Cloudflare D1 SEO catalog (`tenzora-seo`).
 * D1 is catalog-only here: users and comments remain in MongoDB Atlas.
 * Two bounded queries: recent/popular anime first, then latest available
 * episode for just those canonical IDs.
 */
export async function fetchD1Candidates(db, now = new Date(), { cursor = '', pool = 'trending', longTailLimit = 25 } = {}) {
  if (!db?.prepare) return [];
  const selectedPool = ['trending', 'top', 'recent', 'long_tail'].includes(pool) ? pool : 'trending';
  // Fetch ONLY the pool chosen for this run. Fetching every pool plus a
  // long-tail OFFSET batch on each cron tick would burn a large share of
  // the free D1 rows-read budget shared with SEO sync/browse.
  if (selectedPool === 'long_tail') {
    const [cursorCanonical = '', cursorNumberRaw = '0'] = String(cursor || '').split(':');
    const cursorNumber = Number.parseInt(cursorNumberRaw, 10) || 0;
    const result = await db.prepare(`
      SELECT e.canonical_id, a.provider_anilist, a.title_canonical, a.title_english, a.title_romaji, a.image,
             a.description AS anime_description, a.genres,
             e.number, e.title AS episode_title, e.description AS episode_description, e.air_date
      FROM episode e
      JOIN anime a ON a.canonical_id = e.canonical_id
      WHERE a.indexable = 1
        AND COALESCE(a.metadata_state, '') != 'error'
        AND a.provider_anilist IS NOT NULL
        AND CAST(a.provider_anilist AS INTEGER) > 0
        AND (a.genres IS NULL OR a.genres NOT LIKE '%"Hentai"%')
        AND COALESCE(e.available, 1) != 0
        AND e.number > 0
        AND (e.air_date IS NULL OR e.air_date <= ?)
        AND (e.canonical_id > ? OR (e.canonical_id = ? AND e.number > ?))
      ORDER BY e.canonical_id ASC, e.number ASC
      LIMIT ?`).bind(now.toISOString(), cursorCanonical, cursorCanonical, cursorNumber, longTailLimit).all();
    const rows = result?.results || [];
    const candidates = rows.map((row) => ({
      animeId: String(row.provider_anilist),
      title: row.title_english || row.title_canonical || row.title_romaji || `Anime ${row.provider_anilist}`,
      episodeNumber: Number(row.number),
      episodeTitle: row.episode_title || '',
      episodeDescription: row.episode_description || '',
      description: row.anime_description || '',
      genres: parseD1Genres(row.genres),
      airDate: row.air_date || null,
      isLatest: false,
      coverImage: row.image || undefined,
      source: 'd1-long-tail',
      pool: 'long_tail',
    })).filter((candidate) => candidate.animeId && candidate.episodeNumber > 0);
    const last = rows[rows.length - 1];
    candidates.nextCursor = rows.length >= longTailLimit && last ? `${last.canonical_id}:${last.number}` : '';
    return candidates;
  }
  // Weighted pools from actual D1 fields. There are no Most Viewed
  // Day/Week/Month view counters in D1, and `trending` is documented in
  // d1Catalog.js as NULL for every row, so trending falls back to
  // popularity + recent episode activity (same approximation as SEO hubs).
  const poolOrders = {
    trending: '(trending IS NULL) ASC, trending DESC, (popularity IS NULL) ASC, popularity DESC, COALESCE(last_episode_updated_at, content_updated_at, updated_at) DESC',
    top: '(average_score IS NULL) ASC, average_score DESC, (popularity IS NULL) ASC, popularity DESC',
    recent: 'COALESCE(last_episode_updated_at, content_updated_at, updated_at) DESC, (popularity IS NULL) ASC, popularity DESC',
  };
  const result = await db.prepare(`
    SELECT canonical_id, provider_anilist, title_canonical, title_english, image,
           title_romaji, description, genres, popularity, average_score, trending,
           last_episode_updated_at, content_updated_at, updated_at
    FROM anime
    WHERE indexable = 1
      AND COALESCE(metadata_state, '') != 'error'
      AND provider_anilist IS NOT NULL
      AND CAST(provider_anilist AS INTEGER) > 0
      AND title_canonical IS NOT NULL AND title_canonical != ''
      AND (genres IS NULL OR genres NOT LIKE '%"Hentai"%')
    ORDER BY ${poolOrders[selectedPool]}
    LIMIT 30`).bind().all();
  const animeRows = result?.results || [];
  if (!animeRows.length) return [];
  const placeholders = animeRows.map(() => '?').join(', ');
  const episodeResult = await db.prepare(`
    SELECT canonical_id, number, title, description, air_date, available FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY canonical_id ORDER BY number DESC) AS rn
      FROM episode
      WHERE canonical_id IN (${placeholders})
        AND COALESCE(available, 1) != 0
        AND number > 0
        AND (air_date IS NULL OR air_date <= ?)
    ) WHERE rn <= 3
    ORDER BY canonical_id ASC, number DESC`)
    .bind(...animeRows.map((row) => row.canonical_id), now.toISOString()).all();
  const episodesByCanonical = new Map();
  for (const episode of episodeResult?.results || []) {
    const list = episodesByCanonical.get(episode.canonical_id) || [];
    list.push(episode); episodesByCanonical.set(episode.canonical_id, list);
  }
  const candidates = animeRows.flatMap((anime) => {
    const episodes = episodesByCanonical.get(anime.canonical_id) || [];
    return episodes.map((episode, episodeRank) => ({
      animeId: String(anime.provider_anilist),
      title: anime.title_english || anime.title_canonical || anime.title_romaji || `Anime ${anime.provider_anilist}`,
      episodeNumber: Number(episode.number),
      episodeTitle: episode.title || '',
      episodeDescription: episode.description || '',
      description: anime.description || '',
      genres: parseD1Genres(anime.genres),
      airDate: episode.air_date || anime.last_episode_updated_at || null,
      isLatest: episodeRank === 0,
      episodeRank,
      pool: selectedPool,
      popularity: anime.popularity ?? null,
      averageScore: anime.average_score ?? null,
      trending: anime.trending ?? null,
      coverImage: anime.image || undefined,
      source: 'd1-seo-catalog',
    }));
  }).filter((candidate) => candidate.animeId && candidate.episodeNumber > 0);
  candidates.nextCursor = String(cursor || '');
  return candidates;
}


const MOST_VIEWED_KV_KEYS = [
  ['home:v2:most-viewed-day', 3],
  ['home:v3:most-viewed-week', 2],
  ['home:v2:most-viewed-month', 1],
];
/**
 * Priority candidates from the home Most Viewed Day/Week/Month KV lists
 * (same ANIKO_CACHE the home sections serve from). Day ranks weigh most,
 * then Week, then Month; episode metadata comes from the D1 catalog so
 * comments stay grounded in a real aired episode. Any failure returns []
 * and the weighted pool order falls back to trending/top/recent/long-tail.
 */
export async function fetchMostViewedCandidates(deps, now = new Date()) {
  if (!deps?.KV?.get || !deps?.D1?.prepare) return [];
  const scores = new Map();
  for (const [key, weight] of MOST_VIEWED_KV_KEYS) {
    try {
      const raw = await deps.KV.get(key);
      const blob = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const media = Array.isArray(blob?.media) ? blob.media : [];
      media.forEach((item, rank) => {
        const id = String(item?.id || '');
        if (!/^\d+$/.test(id) || item?.isAdult === true) return;
        scores.set(id, (scores.get(id) || 0) + weight * (media.length - rank));
      });
    } catch { /* one missing list must not kill the pool */ }
  }
  if (!scores.size) return [];
  const ids = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([id]) => id);
  const placeholders = ids.map(() => '?').join(', ');
  const animeResult = await deps.D1.prepare(`
    SELECT canonical_id, provider_anilist, title_canonical, title_english, title_romaji, image, description, genres
    FROM anime
    WHERE provider_anilist IN (${placeholders})
      AND (genres IS NULL OR genres NOT LIKE '%"Hentai"%')`).bind(...ids).all();
  const animeRows = animeResult?.results || [];
  if (!animeRows.length) return [];
  const canonicalIds = animeRows.map((row) => row.canonical_id);
  const epPlaceholders = canonicalIds.map(() => '?').join(', ');
  const episodeResult = await deps.D1.prepare(`
    SELECT canonical_id, number, title, description, air_date, available FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY canonical_id ORDER BY number DESC) AS rn
      FROM episode
      WHERE canonical_id IN (${epPlaceholders})
        AND COALESCE(available, 1) != 0
        AND number > 0
        AND (air_date IS NULL OR air_date <= ?)
    ) WHERE rn <= 3
    ORDER BY canonical_id ASC, number DESC`).bind(...canonicalIds, now.toISOString()).all();
  const episodesByCanonical = new Map();
  for (const episode of episodeResult?.results || []) {
    const list = episodesByCanonical.get(episode.canonical_id) || [];
    list.push(episode); episodesByCanonical.set(episode.canonical_id, list);
  }
  const candidates = animeRows.flatMap((anime) => {
    const episodes = episodesByCanonical.get(anime.canonical_id) || [];
    return episodes.map((episode, episodeRank) => ({
      animeId: String(anime.provider_anilist),
      title: anime.title_english || anime.title_canonical || anime.title_romaji || `Anime ${anime.provider_anilist}`,
      episodeNumber: Number(episode.number),
      episodeTitle: episode.title || '',
      episodeDescription: episode.description || '',
      description: anime.description || '',
      genres: parseD1Genres(anime.genres),
      airDate: episode.air_date || null,
      isLatest: episodeRank === 0,
      episodeRank,
      pool: 'most_viewed',
      mvScore: scores.get(String(anime.provider_anilist)) || 0,
      coverImage: anime.image || undefined,
      source: 'most-viewed-kv',
    }));
  }).filter((candidate) => candidate.animeId && candidate.episodeNumber > 0);
  candidates.sort((a, b) => b.mvScore - a.mvScore || a.episodeRank - b.episodeRank);
  candidates.nextCursor = '';
  return candidates;
}

async function loadCandidates(deps, state = {}, pool = 'trending') {
  let candidates = [];
  if (deps.candidates) return deps.candidates;
  if (pool === 'most_viewed') {
    try { candidates = await fetchMostViewedCandidates(deps, deps.now()); } catch { candidates = []; }
    if (candidates.length) return candidates;
    pool = 'trending'; // KV/D1 miss: fall through to the trending pool
  }
  try { candidates = await fetchD1Candidates(deps.D1, deps.now(), { cursor: state.catalogCursor || '', pool }); } catch { /* Mongo catalog fallback below */ }
  const nextCursor = candidates.nextCursor ?? state.catalogCursor ?? '';
  if (candidates.length >= 5) return candidates;
  try {
    const entries = await deps.SeoCatalogEntry.find({ 'providerIds.anilist': { $type: 'string' }, 'episodes.0': { $exists: true } })
      .sort({ lastEpisodeUpdatedAt: -1, contentUpdatedAt: -1, lastFetchedAt: -1 }).limit(50).lean();
    candidates = [...candidates, ...entries.map((e) => catalogCandidate(e, deps.now())).filter(Boolean)];
  } catch { /* popular fallback below */ }
  const unique = [...new Map(candidates.map((c) => [`${c.animeId}:${c.episodeNumber}`, c])).values()];
  unique.nextCursor = nextCursor;
  if (unique.length) return unique;
  const fallback = FALLBACK_CANDIDATES.map((c) => ({ ...c, source: 'fallback-popular', isLatest: false, pool }));
  fallback.nextCursor = nextCursor;
  return fallback;
}

async function ensureDemoUser(User, configuredName, config = {}) {
  const username = configuredName.toLowerCase();
  // Name-based check first: never create an account under a legacy bot's
  // old or future renamed username (would hijack/block the rename).
  if (!config.includeOldAiBots && isOldAiBotUser({ username })) return { collision: configuredName, excludedOldAiBot: true };
  let user = await User.findOne({ username });
  if (user && !config.includeOldAiBots && isOldAiBotUser(user)) return { collision: configuredName, excludedOldAiBot: true };
  if (user) {
    // Explicit env allowlist = owner-designated test account. Flag it without
    // changing profile/password or setting isBot (which would block sign-in).
    if (!user.isDemoAccount) {
      if (typeof user.save === 'function') { user.isDemoAccount = true; await user.save(); }
      else if (typeof User.updateOne === 'function') { await User.updateOne({ _id: user._id }, { $set: { isDemoAccount: true } }); user.isDemoAccount = true; }
      else user.isDemoAccount = true;
    }
    return { user, existing: true };
  }
  try {
    user = await User.create({
      username,
      displayName: configuredName,
      email: `${username.replace(/[^a-z0-9_-]/g, '')}@tenzora-demo.invalid`,
      password: crypto.randomBytes(32).toString('hex'),
      role: 'user',
      isBot: true,
      isDemoAccount: true,
    });
    return { user, created: true };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    user = await User.findOne({ username });
    return user ? { user, existing: true } : { collision: configuredName };
  }
}

/**
 * Universal-adapter boundary for the production architecture:
 * - catalogSource: D1 SEO catalog first, Mongo SEO catalog fallback
 * - accountPool: flagged MongoDB test-account snapshot (or explicit allowlist)
 * - commentWriter: existing MongoDB `realtimecomments` shape; optional
 *   Socket.IO broadcast-only notify; comment/reply Mana + watched Progress
 * - generator: metadata-grounded episode comment text
 * Scheduler/config remains Cloudflare Worker vars + cron in backend-cf.
 */
async function ensureExtraDemoUser(User, configuredName, config = {}) {
  const username = configuredName.toLowerCase();
  if (!config.includeOldAiBots && isOldAiBotUser({ username })) return { collision: configuredName, excludedOldAiBot: true };
  const existing = await User.findOne({ username });
  if (existing && !config.includeOldAiBots && isOldAiBotUser(existing)) return { collision: configuredName, excludedOldAiBot: true };
  if (existing) {
    // Reuse only an already-flagged demo account. An unflagged existing
    // account is a collision: never hijack/flag/use it.
    return existing.isDemoAccount ? { user: existing, existing: true } : { collision: configuredName };
  }
  try {
    const user = await User.create({
      username,
      displayName: configuredName,
      email: `${username.replace(/[^a-z0-9_-]/g, '')}@tenzora-demo.invalid`,
      // Random unusable credential (bcrypt-hashed by User pre-save) +
      // isBot:true, which auth rejects at sign-in. No known/default password.
      password: crypto.randomBytes(48).toString('hex'),
      role: 'user',
      isBot: true,
      isDemoAccount: true,
      autoCommentExtra: true,
      avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(configuredName)}&background=random&color=fff`,
    });
    return { user, created: true };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const raced = await User.findOne({ username });
    return raced?.isDemoAccount ? { user: raced, existing: true } : { collision: configuredName };
  }
}


async function awardAutoCommentMana(deps, user, commentId, now) {
  if (!deps.awardCommentMana || !user?._id && !user?.id) return 0;
  try {
    const result = await deps.awardCommentMana({ userId: user._id || user.id, commentId: String(commentId), now, isAutoGenerated: true });
    return result?.awarded || 0;
  } catch (error) { console.error('auto-comment Mana award failed', error?.message || error); return 0; }
}

async function recordAutoProgress(deps, user, candidate, now) {
  if (!deps.Progress || !user?._id && !user?.id || !candidate?.animeId) return false;
  const userId = user._id || user.id;
  const animeId = String(candidate.animeId);
  const episode = Math.max(1, Number(candidate.episodeNumber) || 1);
  const title = englishOnly(candidate.title, 256) || `Anime ${animeId}`;
  try {
    let existing = null;
    if (typeof deps.Progress.findOne === 'function') {
      const query = deps.Progress.findOne({ user: userId, animeId });
      existing = typeof query?.lean === 'function' ? await query.lean() : await query;
    }
    if (existing && existing.autoComment?.created !== true) return false; // never overwrite genuine progress
    if (existing) {
      if (Number(existing.episode) > episode) {
        if (typeof deps.Progress.updateOne === 'function') await deps.Progress.updateOne({ _id: existing._id, 'autoComment.created': true }, { $set: { 'autoComment.lastActionAt': now } });
        return true;
      }
      const patch = { episode, title, currentTime: 0, updatedAt: now, anilistId: animeId, 'autoComment.lastActionAt': now };
      if (typeof deps.Progress.updateOne === 'function') await deps.Progress.updateOne({ _id: existing._id, 'autoComment.created': true }, { $set: patch });
      else Object.assign(existing, { episode, title, currentTime: 0, updatedAt: now });
      return true;
    }
    const doc = {
      user: userId, animeId, anilistId: animeId, episode, currentTime: 0, title,
      coverImage: candidate.coverImage || undefined, updatedAt: now,
      autoComment: { created: true, source: 'auto-comment', createdAt: now, lastActionAt: now },
    };
    if (typeof deps.Progress.create === 'function') await deps.Progress.create(doc);
    else if (typeof deps.Progress.findOneAndUpdate === 'function') {
      await deps.Progress.findOneAndUpdate({ user: userId, animeId }, { $setOnInsert: doc }, { upsert: true, new: true });
    } else return false;
    return true;
  } catch (error) {
    if (error?.code === 11000) return false; // genuine progress won the race
    return false;
  }
}

export function createAutoCommentAdapters({ deps, env = process.env, random = Math.random } = {}) {
  return {
    catalogSource: { loadCandidates: (state, pool) => loadCandidates(deps, state, pool) },
    accountPool: {
      async load(config, now) {
        const users = [];
        const collisions = [];
        if (config.flaggedOnly) {
          const flagged = await deps.User.find({ isDemoAccount: true });
          const extraSet = new Set((config.extraUsernames || []).map((n) => n.toLowerCase()));
          const eligible = flagged.filter((user) => (config.includeOldAiBots || !isOldAiBotUser(user))
            && (!user.banUntil || new Date(user.banUntil) <= now)
            && !(user.autoCommentExtra && !extraSet.has(user.username)));
          for (const user of eligible) {
            // Public-profile activity queries realtimecomments by
            // user.profileId, so a marked account must have one persisted
            // server-side (same generation auth does on login). Only
            // eligible accounts are mutated; updateOne avoids legacy
            // document validation failing the whole run.
            if (!user.profileId) {
              for (let attempt = 0; attempt < 5 && !user.profileId; attempt += 1) {
                const candidateId = crypto.randomBytes(4).toString('hex');
                const taken = typeof deps.User.findOne === 'function'
                  ? await deps.User.findOne({ profileId: candidateId }) : null;
                if (taken) continue;
                try {
                  if (typeof deps.User.updateOne === 'function') await deps.User.updateOne({ _id: user._id }, { $set: { profileId: candidateId } });
                  else if (typeof user.save === 'function') { user.profileId = candidateId; await user.save(); }
                  user.profileId = candidateId;
                } catch (error) { if (error?.code !== 11000) throw error; }
              }
            }
          }
          users.push(...eligible);
        }
        for (const name of config.usernames) {
          const result = await ensureDemoUser(deps.User, name, config);
          if (result.user && (!result.user.banUntil || new Date(result.user.banUntil) <= now) && !users.some((u) => u.username === result.user.username)) users.push(result.user);
          else if (!result.user) collisions.push(result.collision);
        }
        let createdExtra = 0;
        for (const name of config.extraUsernames || []) {
          if (createdExtra >= 5) {
            const existingExtra = await deps.User.findOne({ username: name.toLowerCase() });
            if (!existingExtra) continue; // create at most 5 new accounts per run
          }
          const result = await ensureExtraDemoUser(deps.User, name, config);
          if (result.created) createdExtra += 1;
          if (result.user && !users.some((u) => u.username === result.user.username)
            && (!result.user.banUntil || new Date(result.user.banUntil) <= now)) users.push(result.user);
          else if (!result.user) { collisions.push(result.collision); console.warn(`auto-comment extra username collision skipped: ${result.collision}`); }
        }
        return { users, collisions };
      },
    },
    generator: { generate: (candidate, username, actionType, options) => generateEpisodeComment(candidate, username, random, actionType, options), reply: (parent, candidate, username, options) => generateAutoReply(parent, candidate, username, random, options) },
    commentWriter: {
      async notify(comment, config, event = 'new_comment') {
        if (!config.commentServiceUrl || !deps.fetchImpl) return false;
        try {
          const target = new URL(config.commentServiceUrl);
          const local = ['localhost', '127.0.0.1', '::1'].includes(target.hostname);
          if ((target.protocol !== 'https:' && !(local && target.protocol === 'http:')) || target.username || target.password) return false;
          const plain = typeof comment.toObject === 'function' ? comment.toObject() : comment;
          const response = await deps.fetchImpl(`${config.commentServiceUrl}/internal/auto-comment-broadcast`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Auto-Comment-Secret': env.AUTO_COMMENT_SECRET || '' },
            body: JSON.stringify({ event, comment: { ...plain, _id: String(plain._id || plain.id) } }),
            signal: AbortSignal.timeout(5000),
          });
          return Boolean(response?.ok);
        } catch { return false; }
      },
      async write(doc, config, user, candidate, now = new Date()) {
        const inserted = await deps.RealtimeComment.create(doc);
        const manaAwarded = await awardAutoCommentMana(deps, user, inserted._id || inserted.id, now);
        const progressRecorded = await recordAutoProgress(deps, user, candidate, now);
        const realtimeNotified = await this.notify(inserted, config, 'new_comment');
        return { inserted, realtimeNotified, manaAwarded, progressRecorded };
      },
      async reply(parent, reply, config, user, candidate, now = new Date()) {
        let updated; let duplicate = false;
        const replyFilter = { _id: parent._id, isAutoGenerated: true, isDeleted: { $ne: true }, 'user.username': { $ne: reply.user?.username }, 'replies.autoComment.dedupeKey': { $ne: reply.autoComment.dedupeKey } };
        if (typeof deps.RealtimeComment.findOneAndUpdate === 'function') {
          // findOneAndUpdate, not findByIdAndUpdate: Mongoose casts the
          // latter down to {_id} and silently drops the dedupe guard.
          const query = deps.RealtimeComment.findOneAndUpdate(replyFilter, { $push: { replies: reply } }, { new: true });
          updated = typeof query?.lean === 'function' ? await query.lean() : await query;
          if (!updated) {
            duplicate = true;
            if (typeof deps.RealtimeComment.findById === 'function') {
              const byId = deps.RealtimeComment.findById(parent._id);
              updated = typeof byId?.lean === 'function' ? await byId.lean() : await byId;
            }
          }
        } else if (typeof deps.RealtimeComment.findByIdAndUpdate === 'function') {
          updated = await deps.RealtimeComment.findByIdAndUpdate(
            replyFilter,
            { $push: { replies: reply } },
            { new: true },
          );
          if (!updated) {
            duplicate = true;
            if (typeof deps.RealtimeComment.findById === 'function') updated = await deps.RealtimeComment.findById(parent._id);
          }
        }
        if (!updated) {
          duplicate = parent.isDeleted === true || parent.user?.username === reply.user?.username
            || (parent.replies || []).some((r) => r.autoComment?.dedupeKey === reply.autoComment?.dedupeKey);
          if (!duplicate) parent.replies = [...(parent.replies || []), reply];
          if (typeof parent.save === 'function') await parent.save();
          updated = parent;
        }
        const manaAwarded = duplicate ? 0 : await awardAutoCommentMana(deps, user, `auto-reply:${reply.autoComment.dedupeKey}`, now);
        const progressRecorded = duplicate ? false : await recordAutoProgress(deps, user, candidate, now);
        const realtimeNotified = await this.notify(updated, config, 'update_comment');
        return { inserted: updated, reply: updated.replies[updated.replies.length - 1], realtimeNotified, manaAwarded, progressRecorded, duplicate };
      },
      async like(parent, user, dedupeKey, config, now, idempotencyKey = null) {
        const username = typeof user === 'string' ? user : user.username;
        const identity = { username, userId: String(user?._id || user?.id || ''), profileId: user?.profileId || '' };
        let updated;
        if (typeof deps.RealtimeComment.updateOne === 'function') {
          const result = await deps.RealtimeComment.updateOne(
            { _id: parent._id, isAutoGenerated: true, isDeleted: { $ne: true }, likedBy: { $ne: username }, 'user.username': { $ne: username } },
            { $addToSet: { likedBy: username }, $inc: { likes: 1 }, $push: { autoLikes: { ...identity, dedupeKey, idempotencyKey, createdAt: now } } },
          );
          if (!result?.modifiedCount && !result?.matchedCount) return { inserted: null, realtimeNotified: false, manaAwarded: 0, duplicate: true };
          updated = typeof deps.RealtimeComment.findById === 'function' ? await deps.RealtimeComment.findById(parent._id) : parent;
        } else {
          if (parent.isDeleted === true || parent.user?.username === username || (parent.likedBy || []).includes(username)) return { inserted: null, realtimeNotified: false, manaAwarded: 0, duplicate: true };
          parent.likedBy = [...(parent.likedBy || []), username];
          parent.likes = (parent.likes || 0) + 1;
          parent.autoLikes = [...(parent.autoLikes || []), { ...identity, dedupeKey, idempotencyKey, createdAt: now }];
          if (typeof parent.save === 'function') await parent.save();
          updated = parent;
        }
        const realtimeNotified = await this.notify(updated, config, 'update_comment');
        return { inserted: updated, realtimeNotified, manaAwarded: 0 };
      },
    },
  };
}

async function loadState(deps) {
  if (!deps.AutoCommentState?.findOne) return deps.state || {};
  try { return await deps.AutoCommentState.findOne({ key: 'default' }).lean() || {}; } catch { return {}; }
}
async function saveState(deps, patch) {
  if (deps.state && typeof deps.state === 'object') Object.assign(deps.state, patch);
  if (!deps.AutoCommentState?.findOneAndUpdate) return;
  try { await deps.AutoCommentState.findOneAndUpdate({ key: 'default' }, { $set: patch }, { upsert: true, new: true }); } catch { /* coverage still derives from comments */ }
}
const userPayload = (user) => ({
  id: String(user._id || user.id || ''), username: user.username, profileId: user.profileId || '',
  displayName: user.displayName || user.username,
  avatar: user.avatar || `https://ui-avatars.com/api/?name=${encodeURIComponent(user.username)}&background=random&color=fff`,
  userFrame: user.userFrame ?? user.frame ?? null, userTitle: user.userTitle ?? user.title ?? null,
  frame: user.userFrame ?? user.frame ?? null, title: user.userTitle ?? user.title ?? null, role: 'user',
});

// Retention cleanup: delete demo auto-comments older than retentionDays
// (default 365). Only documents/replies flagged isAutoGenerated are removed;
// real user comments and real replies are never touched. Auto replies older
// than the cutoff are pulled out of surviving (real or newer) parents.
export async function cleanupOldAutoComments(deps, now = new Date(), retentionDays = 365) {
  if (!retentionDays || retentionDays <= 0) return { deletedComments: 0, pulledRepliesFrom: 0, skipped: true };
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60_000);
  const del = await deps.RealtimeComment.deleteMany({ isAutoGenerated: true, createdAt: { $lt: cutoff } });
  const pull = await deps.RealtimeComment.updateMany(
    { 'replies.isAutoGenerated': true },
    { $pull: { replies: { isAutoGenerated: true, createdAt: { $lt: cutoff } } } },
  );
  return {
    deletedComments: del?.deletedCount ?? 0,
    pulledRepliesFrom: pull?.modifiedCount ?? 0,
    cutoff: cutoff.toISOString(),
  };
}

export async function runAutoComments({ env = process.env, deps: suppliedDeps, random = Math.random, idempotencyKey = '' } = {}) {
  const config = parseAutoCommentConfig(env);
  if (!config.enabled) return { skipped: true, reason: 'disabled', created: 0 };
  if (config.mode !== 'demo_pool') {
    return { skipped: true, reason: 'registered_users_requires_explicit_opt_in', created: 0 };
  }
  if (running) return { skipped: true, reason: 'already_running', created: 0 };

  running = true;
  try {
    // DO-duration guard: jitter-skip BEFORE loading deps/state, so a skipped
    // cron run does no Mongo work and lets the backend DO go back to sleep.
    if (config.skipProbability > 0 && random() < config.skipProbability) {
      return { skipped: true, reason: 'jitter_skip', created: 0, actions: [] };
    }
    const deps = { now: () => new Date(), ...(suppliedDeps || await defaultDeps()) };
    const now = deps.now();
    const state = await loadState(deps);
    // Daily retention cleanup (demo auto-comments > retentionDays old),
    // independent of the 29-35min action slot so it runs even on
    // rate-limited ticks. Failure never blocks commenting.
    let cleanup = null;
    const lastCleanupAt = state.lastCleanupAt ? new Date(state.lastCleanupAt).getTime() : 0;
    if (config.retentionDays > 0 && now.getTime() - lastCleanupAt >= 24 * 60 * 60_000) {
      try {
        cleanup = await cleanupOldAutoComments(deps, now, config.retentionDays);
        await saveState(deps, { lastCleanupAt: now });
        if (cleanup.deletedComments || cleanup.pulledRepliesFrom) {
          console.log('auto-comment cleanup', JSON.stringify(cleanup));
        }
      } catch (err) { console.log('auto-comment cleanup failed', String(err?.message || err).slice(0, 200)); }
    }
    if (idempotencyKey && state.lastIdempotencyKey === idempotencyKey) {
      return { skipped: true, reason: 'duplicate_run', created: 0, comments: [], actions: state.lastResult?.actions || [], collisions: state.lastResult?.collisions || [] };
    }
    const latest = await deps.RealtimeComment.findOne({ isAutoGenerated: true }).sort({ createdAt: -1 }).lean();
    if (idempotencyKey && latest?.autoComment?.idempotencyKey === idempotencyKey) {
      return { skipped: true, reason: 'duplicate_run', created: 0, comments: [], actions: [], collisions: [] };
    }
    const lastActionAt = state.lastActionAt || latest?.createdAt;
    // Randomized 29-35min gap: nextActionAt is stored after each action;
    // cron ticks every 5min, so the first tick at/after it lands 30 or 35min
    // after the previous action (never exact-30 every time, never >35).
    const storedNext = state.nextActionAt ? new Date(state.nextActionAt).getTime() : NaN;
    const nextActionAt = Number.isFinite(storedNext) ? storedNext
      : (lastActionAt ? new Date(lastActionAt).getTime() + config.minIntervalMinutes * 60_000 : 0);
    if (nextActionAt && now.getTime() < nextActionAt) {
      return { skipped: true, reason: 'rate_limited', created: 0, actions: [], nextActionAt: new Date(nextActionAt).toISOString() };
    }

    const adapters = createAutoCommentAdapters({ deps, env, random });
    // Marking is a snapshot of current owner test accounts, excluding the
    // legacy 20 AI bots unless AUTO_COMMENT_INCLUDE_OLD_AI_BOTS=true.
    // Admins/moderators
    // marked in that snapshot remain eligible and are posted with role=user.
    const { users: demoUsers, collisions } = await adapters.accountPool.load(config, now);
    if (!demoUsers.length) return { skipped: true, reason: 'no_verified_demo_users', collisions, created: 0 };

    const candidateBatches = new Map();
    let pendingCursor = state.catalogCursor || '';
    const recent = await deps.RealtimeComment.find({ isAutoGenerated: true })
      .sort({ createdAt: -1 }).limit(2000).lean();
    if (idempotencyKey && recent.some((c) => (c.replies || []).some((r) => r.autoComment?.idempotencyKey === idempotencyKey)
      || (c.autoLikes || []).some((like) => like.idempotencyKey === idempotencyKey))) {
      return { skipped: true, reason: 'duplicate_run', created: 0, comments: [], actions: [], collisions };
    }
    const recentHashes = new Set(recent.map((c) => c.autoComment?.contentHash).filter(Boolean));
    const recentUserEpisode = new Set(recent.map((c) => `${c.user?.username}:${c.animeId}:${c.episodeNumber}`));
    let lastUsername = latest?.user?.username || '';
    const lastUsedAt = new Map();
    const lastCandidateAt = new Map();
    const noteUsed = (username, at, index) => {
      if (!username) return;
      const prev = lastUsedAt.get(username);
      if (!prev || at > prev.at) lastUsedAt.set(username, { at, index });
    };
    recent.forEach((comment, index) => {
      const username = comment.user?.username;
      const at = new Date(comment.createdAt).getTime() || 0;
      noteUsed(username, at, index);
      const candidateKey = `${comment.animeId}:${comment.episodeNumber}`;
      if (!lastCandidateAt.has(candidateKey)) lastCandidateAt.set(candidateKey, { at, index });
    });
    const byLeastRecent = (map, keyOf) => (a, b) => {
      const av = map.get(keyOf(a)); const bv = map.get(keyOf(b));
      if (!av && !bv) return 0;
      if (!av) return -1;
      if (!bv) return 1;
      return av.at - bv.at || bv.index - av.index;
    };
    const coverage = new Map();
    const recentEmojis = [];
    for (const comment of recent) {
      const key = `${comment.animeId}:${comment.episodeNumber}`;
      coverage.set(key, (coverage.get(key) || 0) + 1);
      for (const match of String(comment.content || '').matchAll(/\p{Extended_Pictographic}/gu)) {
        if (recentEmojis.length < 12) recentEmojis.push(match[0]);
      }
      for (const reply of comment.replies || []) {
        if (reply.isAutoGenerated) {
          noteUsed(reply.user?.username, new Date(reply.createdAt || comment.createdAt).getTime() || 0, 0);
          if (reply.autoComment?.contentHash) recentHashes.add(reply.autoComment.contentHash);
        }
      }
      for (const like of comment.autoLikes || []) {
        noteUsed(like.username, new Date(like.createdAt || comment.createdAt).getTime() || 0, 0);
      }
    }
    const loadPool = async (pool) => {
      if (candidateBatches.has(pool)) return candidateBatches.get(pool);
      let batch;
      if (deps.candidates) {
        const pooled = deps.candidates.filter((c) => c.pool);
        batch = pooled.length ? deps.candidates.filter((c) => c.pool === pool) : deps.candidates.map((c) => ({ ...c, pool }));
      } else {
        batch = await adapters.catalogSource.loadCandidates({ ...state, catalogCursor: pendingCursor }, pool);
        if (pool === 'long_tail' && batch.nextCursor !== undefined) pendingCursor = batch.nextCursor;
      }
      // Exact per-episode coverage for this batch (recent window alone
      // would forget older episodes once auto comments pass the limit).
      if (batch.length && typeof deps.RealtimeComment.aggregate === 'function') {
        try {
          const keys = [...new Set(batch.map((c) => `${c.animeId}:${c.episodeNumber}`))];
          const rowsOrCursor = await deps.RealtimeComment.aggregate([
            { $match: { isAutoGenerated: true, $expr: { $in: [{ $concat: ['$animeId', ':', '$episodeNumber'] }, keys] } } },
            { $group: { _id: { animeId: '$animeId', episodeNumber: '$episodeNumber' }, count: { $sum: 1 } } },
          ]);
          const rows = Array.isArray(rowsOrCursor) ? rowsOrCursor : await rowsOrCursor.toArray();
          for (const row of rows) {
            const key = `${row._id.animeId}:${row._id.episodeNumber}`;
            coverage.set(key, Math.max(coverage.get(key) || 0, row.count || 0));
          }
        } catch { /* recent-window coverage remains */ }
      }
      candidateBatches.set(pool, batch);
      return batch;
    };
    const created = [];
    const actions = [];

    // A reply/like alone is invisible in LIVE COMMENTS, so it must not
    // consume the 29-35min slot: allow one extra iteration that forces a
    // visible comment/question in the same run.
    let extraSlots = 0;
    for (let index = 0; index < config.perRun + extraSlots; index += 1) {
      // Kill switch re-checked per drip step: flipping
      // AUTO_COMMENTS_ENABLED=false stops the rest of this run too.
      if (String(env?.AUTO_COMMENTS_ENABLED || '').trim().toLowerCase() !== 'true') break;
      const eligibleUsers = demoUsers.filter((user) => {
        if (demoUsers.length > 1 && user.username === lastUsername) return false;
        const last = lastUsedAt.get(user.username);
        return !last || config.accountCooldownMinutes === 0 || now.getTime() - last.at >= config.accountCooldownMinutes * 60_000;
      });
      const pool = eligibleUsers; // all on cooldown => skip this drip tick
      const orderedUsers = [...pool]
        .map((user) => ({ user, tie: random() }))
        .sort((a, b) => byLeastRecent(lastUsedAt, (entry) => entry.user.username)(a, b) || a.tie - b.tie)
        .map(({ user }) => user);
      if (!orderedUsers.length) break;
      const user = orderedUsers[0];

      // Reply/like only ever target auto-generated comments, never real users,
      // never self, and never a parent already saturated with auto replies.
      const replyTargets = recent.filter((c) => c.isAutoGenerated && !c.isDeleted && !c.bannedByRole && !c.bannedReason && c.user?.username !== user.username
        && (c.replies || []).filter((r) => r.isAutoGenerated && !r.isDeleted).length < 2
        && !(c.replies || []).some((r) => r.isAutoGenerated && r.user?.username === user.username));
      const likeTargets = recent.filter((c) => c.isAutoGenerated && !c.isDeleted && !c.bannedByRole && !c.bannedReason && c.user?.username !== user.username
        && !(c.likedBy || []).includes(user.username));
      let actionType = index >= config.perRun
        ? (random() < config.actionWeights.question / Math.max(0.0001, config.actionWeights.comment + config.actionWeights.question) ? 'question' : 'comment')
        : chooseAutoCommentAction(config, random, { canReply: replyTargets.length > 0, canLike: likeTargets.length > 0 });
      let action = null;

      if (actionType === 'like' || actionType === 'reply') {
        const targets = [...(actionType === 'like' ? likeTargets : replyTargets)]
          .map((target) => ({ target, tie: random() }))
          .sort((a, b) => ((a.target.likes || 0) + (a.target.replies?.length || 0)) - ((b.target.likes || 0) + (b.target.replies?.length || 0)) || a.tie - b.tie)
          .map(({ target }) => target);
        const parent = targets[0];
        const candidate = [...candidateBatches.values()].flat().find((c) => String(c.animeId) === String(parent.animeId) && Number(c.episodeNumber) === Number(parent.episodeNumber))
          || { animeId: parent.animeId, episodeNumber: parent.episodeNumber, title: parent.autoComment?.animeTitle || 'this anime', genres: [] };
        if (actionType === 'like') {
          const dedupeKey = crypto.createHash('sha256').update(`like:${parent._id}:${user.username}`).digest('hex');
          const written = await adapters.commentWriter.like(parent, user, dedupeKey, config, now, idempotencyKey || null);
          if (written.inserted) {
            if (!(parent.likedBy || []).includes(user.username)) {
              parent.likedBy = [...(parent.likedBy || []), user.username];
              parent.likes = (parent.likes || 0) + 1;
              parent.autoLikes = [...(parent.autoLikes || []), { username: user.username, userId: String(user._id || user.id || ''), profileId: user.profileId || '', dedupeKey, idempotencyKey: idempotencyKey || null, createdAt: now }];
            }
            action = { type: 'like', id: String(parent._id), username: user.username, animeId: String(parent.animeId), episodeNumber: String(parent.episodeNumber), realtimeNotified: written.realtimeNotified, manaAwarded: 0 };
          }
        } else {
          const content = adapters.generator.reply(parent, candidate, user.username, { emojiRate: config.emojiRate, recentEmojis });
          const contentHash = crypto.createHash('sha256').update(`reply:${parent._id}:${content.toLowerCase()}`).digest('hex');
          if (!recentHashes.has(contentHash) && isEnglishOnlyText(content)) {
            const reply = {
              user: userPayload(user), content, replyToId: null, likes: 0, dislikes: 0, likedBy: [], dislikedBy: [], isDeleted: false,
              isAutoGenerated: true,
              autoComment: { source: 'demo_pool', dedupeKey: contentHash, contentHash, idempotencyKey: idempotencyKey || null, actionType: 'reply', language: 'en', generatedAt: now },
              createdAt: now,
            };
            const written = await adapters.commentWriter.reply(parent, reply, config, user, candidate, now);
            if (!written.duplicate) {
              if (!(parent.replies || []).some((r) => r.autoComment?.dedupeKey === reply.autoComment?.dedupeKey)) parent.replies = [...(parent.replies || []), reply];
              recentHashes.add(contentHash);
              action = { type: 'reply', id: String(parent._id), username: user.username, animeId: String(parent.animeId), episodeNumber: String(parent.episodeNumber), content, realtimeNotified: written.realtimeNotified, manaAwarded: written.manaAwarded || 0, progressRecorded: Boolean(written.progressRecorded) };
            }
          }
        }
        if (!action) actionType = 'comment';
      }

      if (!action) {
        // Weighted pool first; if every candidate there is capped/cooled
        // down, fall back to the other pools instead of stalling the drip.
        // Only pools actually needed are loaded from D1 (quota protection).
        const chosenPool = chooseCandidatePool(config, random);
        const poolOrder = [chosenPool, ...Object.keys(config.poolWeights).filter((pool) => pool !== chosenPool)
          .sort((a, b) => config.poolWeights[b] - config.poolWeights[a])];
        for (const pool of poolOrder) {
          if (action) break;
          const poolCandidates = await loadPool(pool);
          const orderedCandidates = [...poolCandidates]
            .map((candidate, rank) => ({ candidate, rank, tie: random() }))
            .sort((a, b) => {
              const aKey = `${a.candidate.animeId}:${a.candidate.episodeNumber}`;
              const bKey = `${b.candidate.animeId}:${b.candidate.episodeNumber}`;
              return (coverage.get(aKey) || 0) - (coverage.get(bKey) || 0)
                || byLeastRecent(lastCandidateAt, (entry) => `${entry.candidate.animeId}:${entry.candidate.episodeNumber}`)(a, b)
                || (a.candidate.episodeRank || 0) - (b.candidate.episodeRank || 0) || a.rank - b.rank || a.tie - b.tie;
            })
            .map(({ candidate }) => candidate);
          for (const candidate of orderedCandidates) {
            const key = `${candidate.animeId}:${candidate.episodeNumber}`;
            if ((coverage.get(key) || 0) >= config.perEpisodeCap) continue;
            const lastCovered = lastCandidateAt.get(key);
            if (lastCovered && config.episodeCooldownMinutes > 0 && now.getTime() - lastCovered.at < config.episodeCooldownMinutes * 60_000) continue;
            if (recentUserEpisode.has(`${user.username}:${key}`)) continue;
            // Regenerate a few times on a duplicate hash instead of
            // discarding the candidate: template collisions must never
            // stall the drip or eat the 29-35min visible-comment slot.
            let content = ''; let contentHash = '';
            for (let attempt = 0; attempt < 4; attempt += 1) {
              content = adapters.generator.generate(candidate, user.username, actionType, { emojiRate: config.emojiRate, recentEmojis });
              if (!isEnglishOnlyText(content)) { content = ''; continue; }
              contentHash = crypto.createHash('sha256').update(`${candidate.animeId}:${candidate.episodeNumber}:${content.toLowerCase()}`).digest('hex');
              if (!recentHashes.has(contentHash)) break;
              content = '';
            }
            if (!content) continue;
            // dedupeKey is always the content hash: the unique index then
            // blocks an identical comment even from a concurrent isolate
            // with a stale recent-window read / different idempotency key.
            const dedupeKey = contentHash;
            try {
              const written = await adapters.commentWriter.write({
                animeId: String(candidate.animeId), episodeNumber: String(candidate.episodeNumber),
                user: userPayload(user), content, likes: 0, dislikes: 0, likedBy: [], dislikedBy: [], replies: [], autoLikes: [], isDeleted: false, isPinned: false,
                isAutoGenerated: true,
                autoComment: {
                  source: 'demo_pool', dedupeKey, contentHash, idempotencyKey: idempotencyKey || null,
                  animeTitle: englishOnly(candidate.title, 256) || null,
                  episodeTitle: englishOnly(candidate.episodeTitle, 256) || null,
                  candidateSource: candidate.source || 'unknown', pool: candidate.pool || pool, generatedAt: now,
                  actionType, language: 'en',
                },
              }, config, user, candidate, now);
              const inserted = written.inserted;
              recentHashes.add(contentHash);
              recentUserEpisode.add(`${user.username}:${key}`);
              coverage.set(key, (coverage.get(key) || 0) + 1);
              lastCandidateAt.set(key, { at: now.getTime(), index: -1 });
              recent.unshift(inserted);
              action = { type: actionType, id: String(inserted._id || inserted.id), username: user.username, animeId: String(candidate.animeId), episodeNumber: String(candidate.episodeNumber), content, realtimeNotified: written.realtimeNotified, manaAwarded: written.manaAwarded || 0, progressRecorded: Boolean(written.progressRecorded) };
              created.push(action);
              break;
            } catch (error) {
              if (error?.code === 11000) return { skipped: true, reason: 'duplicate_run', created: created.length, comments: created, actions, collisions };
              throw error;
            }
          }
        }
      }
      if (!action) break;
      actions.push(action);
      if ((action.type === 'reply' || action.type === 'like')
        && !actions.some((a) => a.type === 'comment' || a.type === 'question')) extraSlots = 1;
      lastUsername = user.username;
      lastUsedAt.set(user.username, { at: now.getTime(), index: -1 });
      const counts = { ...(state.actionCounts || {}) };
      counts[action.type] = (counts[action.type] || 0) + 1;
      state.actionCounts = counts;
      // The 29-35min slot advances ONLY once a visible comment/question
      // exists in this run. A reply/like alone keeps nextActionAt due, so
      // if the extra visible iteration fails, the next 5min cron tick
      // retries instead of the slot being silently eaten for ~35min.
      const hasVisible = actions.some((a) => a.type === 'comment' || a.type === 'question');
      const nextIntervalMinutes = hasVisible
        ? config.minIntervalMinutes + random() * Math.max(0, config.maxIntervalMinutes - config.minIntervalMinutes)
        : 0;
      await saveState(deps, {
        lastActionAt: now, lastActionType: action.type, lastUsername: user.username,
        nextActionAt: new Date(now.getTime() + nextIntervalMinutes * 60_000), nextIntervalMinutes,
        lastAnimeId: action.animeId, lastEpisodeNumber: action.episodeNumber,
        catalogCursor: pendingCursor,
        actionCounts: counts, lastIdempotencyKey: idempotencyKey || state.lastIdempotencyKey || null,
        lastResult: { actions, collisions },
      });
    }
    if (pendingCursor !== (state.catalogCursor || '')) {
      // Long-tail cursor advances even when the batch was capped/cooled
      // down or another action type won, so coverage cannot stick forever.
      await saveState(deps, { catalogCursor: pendingCursor });
    }
    const poolStats = {
      poolSize: demoUsers.length,
      neverUsed: demoUsers.filter((u) => !lastUsedAt.has(u.username)).length,
      usedInWindow: demoUsers.filter((u) => lastUsedAt.has(u.username)).length,
    };
    return { skipped: actions.length === 0, reason: actions.length ? undefined : 'no_non_duplicate_candidate', created: created.length, comments: created, actions, collisions, poolStats };
  } finally {
    running = false;
  }
}

export function createAutoCommentHandler(options = {}) {
  return async (req, res) => {
    const env = options.env || process.env;
    const config = parseAutoCommentConfig(env);
    const provided = req.get?.('x-auto-comment-secret') || req.headers?.['x-auto-comment-secret'];
    if (String(config.secret || '').length < 32 || !timingSafeSecretEqual(provided, config.secret)) {
      return res.status(401).json({ success: false, message: 'Unauthorized' });
    }
    if (!config.enabled) return res.json({ skipped: true, reason: 'disabled', created: 0 });
    try {
      const idempotencyKey = clean(req.get?.('x-idempotency-key') || req.headers?.['x-idempotency-key'] || req.body?.idempotencyKey, 200);
      const result = await runAutoComments({ env, deps: options.deps, random: options.random, idempotencyKey });
      return res.json({ success: true, ...result });
    } catch {
      return res.status(500).json({ success: false, message: 'Auto-comment run failed' });
    }
  };
}
