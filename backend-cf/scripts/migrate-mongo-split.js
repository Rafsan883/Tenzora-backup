// Mongo split migration: copy SEO catalog + episode comments from the main
// cluster (MONGO_URI, users stay there) to their own clusters.
//   MONGO_SEO_URI      -> seocatalogentries, seocatalogstates
//   MONGO_COMMENTS_URI -> realtimecomments, autocommentstates
// Dry-run by default (counts only). Pass --apply to copy. Copy is an
// upsert by _id in batches, so re-running is safe and resumable; the
// source collections are never modified or deleted (rollback = remove
// the split secret from the Worker, reads fall back to the main copy).
// URIs come from the environment only; never paste them into chat/code.
import mongoose from 'mongoose';
import process from 'node:process';

const PLAN = [
  { env: 'MONGO_SEO_URI', label: 'tenzora-seo', collections: ['seocatalogentries', 'seocatalogstates'] },
  { env: 'MONGO_COMMENTS_URI', label: 'tenzora-comments', collections: ['realtimecomments', 'autocommentstates'] },
];
const BATCH = 500;

async function copyCollection(sourceDb, targetDb, name, apply) {
  const source = sourceDb.collection(name);
  const target = targetDb.collection(name);
  const sourceCount = await source.countDocuments();
  const targetBefore = await target.countDocuments();
  let copied = 0;
  if (apply && sourceCount > 0) {
    const cursor = source.find({}, { batchSize: BATCH });
    let ops = [];
    for await (const doc of cursor) {
      ops.push({ replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true } });
      if (ops.length >= BATCH) {
        const res = await target.bulkWrite(ops, { ordered: false });
        copied += res.upsertedCount + res.modifiedCount;
        ops = [];
      }
    }
    if (ops.length) {
      const res = await target.bulkWrite(ops, { ordered: false });
      copied += res.upsertedCount + res.modifiedCount;
    }
    // Recreate source indexes on the target (unique dedupe/slug guards).
    for (const index of await source.indexes()) {
      if (index.name === '_id_') continue;
      const { key, name: indexName, v, ns, ...options } = index;
      await target.createIndex(key, { ...options, name: indexName });
    }
  }
  const targetAfter = await target.countDocuments();
  return { collection: name, sourceCount, targetBefore, copied, targetAfter, ok: !apply || targetAfter >= sourceCount };
}

export async function runMongoSplitMigration({ env = process.env, apply = false, connect = null } = {}) {
  if (!env.MONGO_URI) throw new Error('MONGO_URI is required');
  const open = connect || (async (uri) => {
    const conn = mongoose.createConnection();
    await conn.openUri(uri, { serverSelectionTimeoutMS: 10000, family: 4 });
    return conn;
  });
  const main = await open(env.MONGO_URI);
  const report = { apply, targets: [] };
  try {
    for (const step of PLAN) {
      if (!env[step.env]) {
        report.targets.push({ label: step.label, skipped: `${step.env} not set` });
        continue;
      }
      const target = await open(env[step.env]);
      try {
        const collections = [];
        for (const name of step.collections) {
          collections.push(await copyCollection(main.db, target.db, name, apply));
        }
        report.targets.push({ label: step.label, host: target.host, collections });
      } finally {
        await target.close();
      }
    }
  } finally {
    await main.close();
  }
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const apply = process.argv.includes('--apply');
  runMongoSplitMigration({ apply })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
      const bad = report.targets.some((t) => t.collections?.some((c) => !c.ok));
      process.exit(bad ? 1 : 0);
    })
    .catch((error) => { console.error(error.message); process.exit(1); });
}
