// Realtime (episode) comment Mana — wired into comment-service, writing to
// the same MongoDB `manaevents` ledger and `users.mana` via atomic $inc.
let indexEnsured = false;

export async function awardRealtimeCommentMana(db, userId, commentId) {
  if (!db || !userId || !commentId) return { awarded: 0 };
  if (!indexEnsured) {
    try {
      await db.collection('manaevents').createIndex({ key: 1 }, { unique: true });
      await db.collection('manaevents').createIndex({ user: 1, day: 1, reason: 1 });
      await db.collection('manaevents').createIndex({ user: 1, day: 1, reason: 1, slot: 1 }, { unique: true, partialFilterExpression: { slot: { $type: 'number' } } });
    } catch (error) {
      // Do not make every comment retry a failing index build (e.g.
      // pre-existing duplicate keys). Production setup verifies the slot
      // index exists before enabling; cap safety depends on it.
      console.error('Mana index ensure failed', error?.message || error);
    } finally {
      indexEnsured = true;
    }
  }
  const day = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10); // Asia/Dhaka
  const uid = typeof userId === 'string' && /^[a-f\d]{24}$/i.test(userId)
    ? new (await import('mongodb')).ObjectId(userId)
    : userId;
  const agg = await db.collection('manaevents').aggregate([
    { $match: { user: uid, day, reason: 'comment' } },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]).toArray();
  const key = `comment:${uid}:${commentId}`;
  if (await db.collection('manaevents').findOne({ key })) return { awarded: 0, duplicate: true };
  const already = agg[0]?.total || 0;
  if (already >= 25) return { awarded: 0, capped: true };
  for (let slot = Math.floor(already / 5); slot < 5; slot += 1) {
    const amount = Math.max(0, Math.min(5, 25 - already));
    if (!amount) return { awarded: 0, capped: true };
    try {
      await db.collection('manaevents').insertOne({
        user: uid, key, reason: 'comment', amount, day, slot,
        commentId: String(commentId), createdAt: new Date(), updatedAt: new Date(),
      });
    } catch (err) {
      if (err?.code === 11000 && err?.keyPattern?.slot) continue;
      if (err?.code === 11000) return { awarded: 0, duplicate: true };
      throw err;
    }
    const res = await db.collection('users').updateOne({ _id: uid }, { $inc: { mana: amount } });
    if (!res.matchedCount) {
      await db.collection('manaevents').deleteOne({ key });
      return { awarded: 0 };
    }
    return { awarded: amount };
  }
  return { awarded: 0, capped: true };
}
