// Server-side mongo-split migration. Runs inside tenzora-backend where
// MONGO_URI / MONGO_SEO_URI / MONGO_COMMENTS_URI already live as Worker
// bindings, so URIs never pass through chat, reports, or a local shell.
// Counts only in the report. Copy = upsert by _id, chunked by offset so
// each request stays small; re-running any chunk is safe. Source is
// never modified/deleted. Reads stay on main until MONGO_SPLIT_ACTIVE.
import mongoose from 'mongoose';
import process from 'node:process';

export const MONGO_SPLIT_PLAN = {
  seo: { env: 'MONGO_SEO_URI', collections: ['seocatalogentries', 'seocatalogstates'] },
  comments: { env: 'MONGO_COMMENTS_URI', collections: ['realtimecomments', 'autocommentstates'] },
};

async function open(uri) {
  const conn = mongoose.createConnection();
  await conn.openUri(uri, { serverSelectionTimeoutMS: 10000, family: 4, maxPoolSize: 5 });
  return conn;
}

export async function runMongoSplitChunk({ env = process.env, target, collection, apply = false, offset = 0, limit = 1000, connect = open } = {}) {
  const plan = MONGO_SPLIT_PLAN[target];
  if (!plan) throw new Error('target must be seo|comments');
  if (!plan.collections.includes(collection)) throw new Error(`collection not in ${target} plan`);
  if (!env.MONGO_URI) throw new Error('MONGO_URI not set');
  if (!env[plan.env]) throw new Error(`${plan.env} not set`);
  const lim = Math.min(2000, Math.max(1, Number(limit) || 1000));
  const off = Math.max(0, Number(offset) || 0);
  const main = await connect(env.MONGO_URI);
  const dest = await connect(env[plan.env]);
  try {
    const source = main.db.collection(collection);
    const targetColl = dest.db.collection(collection);
    const [sourceCount, targetBefore] = await Promise.all([
      source.countDocuments(), targetColl.countDocuments(),
    ]);
    let copied = 0;
    if (apply) {
      const docs = await source.find({}).sort({ _id: 1 }).skip(off).limit(lim).toArray();
      if (docs.length) {
        const res = await targetColl.bulkWrite(
          docs.map((doc) => ({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } })),
          { ordered: false },
        );
        copied = res.upsertedCount + res.modifiedCount;
      }
      if (off === 0) {
        for (const index of await source.indexes()) {
          if (index.name === '_id_') continue;
          const { key, name, v, ns, ...options } = index;
          await targetColl.createIndex(key, { ...options, name });
        }
      }
    }
    const targetAfter = await targetColl.countDocuments();
    const nextOffset = off + lim < sourceCount ? off + lim : null;
    return {
      target, collection, apply, offset: off, limit: lim, copied,
      sourceCount, targetBefore, targetAfter, nextOffset,
      complete: targetAfter >= sourceCount,
    };
  } finally {
    await Promise.allSettled([main.close(), dest.close()]);
  }
}

