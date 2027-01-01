import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { splitModel, getSplitConnection, isSplitActive } from '../src/config/db.js';
import SeoCatalogEntry from '../src/models/SeoCatalogEntry.js';
import RealtimeComment from '../src/models/RealtimeComment.js';

test('split models fall back to main connection without split secrets', () => {
  assert.equal(isSplitActive('seo'), false);
  assert.equal(isSplitActive('comments'), false);
  assert.equal(getSplitConnection('seo'), mongoose.connection);
  assert.equal(SeoCatalogEntry.modelName, 'SeoCatalogEntry');
  assert.equal(RealtimeComment.modelName, 'RealtimeComment');
  assert.equal(SeoCatalogEntry.collection.name, 'seocatalogentries');
  assert.equal(RealtimeComment.collection.name, 'realtimecomments');
});

test('split model proxy supports construct + statics', () => {
  const schema = new mongoose.Schema({ title: String });
  const Model = splitModel('SplitProbe', schema, 'comments');
  const doc = new Model({ title: 'x' });
  assert.equal(doc.title, 'x');
  assert.equal(typeof Model.find, 'function');
  assert.equal(typeof Model.create, 'function');
});

test('migration chunk validates plan and reports counts only', async () => {
  const { runMongoSplitChunk } = await import('../src/services/mongoSplitMigrationService.js');
  const docs = [{ _id: 1 }, { _id: 2 }, { _id: 3 }];
  const mk = (store) => ({
    db: { collection: () => ({
      countDocuments: async () => store.length,
      find: () => ({ sort: () => ({ skip: (o) => ({ limit: (l) => ({ toArray: async () => store.slice(o, o + l) }) }) }) }),
      bulkWrite: async (ops) => { for (const op of ops) if (!store.find(d => d._id === op.replaceOne.filter._id)) store.push(op.replaceOne.replacement); return { upsertedCount: ops.length, modifiedCount: 0 }; },
      indexes: async () => [{ name: '_id_', key: { _id: 1 } }],
      createIndex: async () => {},
    }) },
    close: async () => {},
  });
  const target = [];
  const connect = async (uri) => mk(uri === 'main' ? docs : target);
  const env = { MONGO_URI: 'main', MONGO_SEO_URI: 'seo' };
  const r1 = await runMongoSplitChunk({ env, connect, target: 'seo', collection: 'seocatalogentries', apply: true, offset: 0, limit: 2 });
  assert.equal(r1.sourceCount, 3); assert.equal(r1.targetAfter, 2); assert.equal(r1.nextOffset, 2); assert.equal(r1.complete, false);
  const r2 = await runMongoSplitChunk({ env, connect, target: 'seo', collection: 'seocatalogentries', apply: true, offset: 2, limit: 2 });
  assert.equal(r2.targetAfter, 3); assert.equal(r2.complete, true); assert.equal(r2.nextOffset, null);
  await assert.rejects(() => runMongoSplitChunk({ env, connect, target: 'seo', collection: 'users' }), /not in seo plan/);
});
