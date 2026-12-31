import mongoose from 'mongoose';
import User from '../src/models/User.js';
import { isOldAiBotUser } from '../src/data/botRenameMap.js';

export function parseMarkArgs(argv = []) {
  const expected = argv.find((arg) => arg.startsWith('--expected-total='));
  return {
    confirm: argv.includes('--confirm') || process.env.AUTO_COMMENT_MARK_CONFIRM === 'true',
    expectedTotal: expected ? Number.parseInt(expected.split('=')[1], 10) : null,
    usernames: argv.filter((arg) => !arg.startsWith('--')).map((v) => v.toLowerCase()),
    includeOldAiBots: argv.includes('--include-old-ai-bots') || process.env.AUTO_COMMENT_INCLUDE_OLD_AI_BOTS === 'true',
  };
}

export const DEMO_LABEL = ' (Demo)';
export const DEMO_BIO = 'Demo account for TenZora testing.';

export function labelDisplayName(displayName, username) {
  const base = String(displayName || username || '').trim();
  return /\(demo\)$/i.test(base) ? base : `${base}${DEMO_LABEL}`;
}

async function lean(query) {
  return typeof query?.lean === 'function' ? query.lean() : query;
}

/**
 * One-time snapshot enrollment for the owner's current test accounts.
 * With no usernames, this matches every eligible account existing when the
 * script runs. The legacy 20 AI bots are excluded (listed separately)
 * unless --include-old-ai-bots / AUTO_COMMENT_INCLUDE_OLD_AI_BOTS=true.
 * It is not a recurring query-all-users rule: accounts registered later remain
 * unflagged and are excluded until the owner explicitly marks/lists them.
 */
export async function markDemoUsers({ UserModel = User, usernames = [], confirm = false, expectedTotal = null, includeOldAiBots = false } = {}) {
  const scope = usernames.length ? 'named_accounts' : 'all_current_accounts';
  const filter = usernames.length ? { username: { $in: usernames } } : {};
  const [totalAccounts, accounts] = await Promise.all([
    UserModel.countDocuments({}),
    (async () => { const query = UserModel.find(filter); return lean(typeof query?.select === 'function' ? query.select('username email isBot autoCommentExtra isDemoAccount role banUntil') : query); })(),
  ]);
  const excludedOldAiBots = includeOldAiBots ? [] : accounts.filter((account) => isOldAiBotUser(account));
  const eligible = accounts.filter((account) => includeOldAiBots || !isOldAiBotUser(account));
  const usernamesFound = eligible.map((account) => account.username).filter(Boolean).sort();
  const alreadyFlagged = eligible.filter((account) => account.isDemoAccount === true).length;
  const report = {
    dryRun: !confirm,
    scope,
    totalAccounts,
    matched: eligible.length,
    eligibleTotal: eligible.length,
    excludedOldAiBotCount: excludedOldAiBots.length,
    excludedOldAiBots: excludedOldAiBots.map((a) => a.username).filter(Boolean).sort(),
    includeOldAiBots,
    alreadyFlagged,
    toMark: eligible.length - alreadyFlagged,
    adminAccounts: eligible.filter((account) => account.role === 'admin').length,
    currentlyBannedAccounts: eligible.filter((account) => account.banUntil && new Date(account.banUntil) > new Date()).length,
    usernames: usernamesFound,
    modified: 0,
  };
  if (!confirm) return report;
  if (usernames.length && eligible.length + excludedOldAiBots.length !== usernames.length) {
    return { ...report, aborted: true, reason: 'named_account_missing' };
  }
  if (!Number.isFinite(expectedTotal)) {
    return { ...report, aborted: true, reason: 'expected_total_required' };
  }
  // Guard against an account registering between dry-run review and confirm:
  // owner passes the reviewed total; mismatch aborts before any write.
  // expected-total is the reviewed ELIGIBLE count (old AI bots excluded),
  // so registering/excluding legacy bots cannot silently change the pool.
  if (expectedTotal !== eligible.length) {
    return { ...report, aborted: true, reason: 'account_count_changed_since_dry_run' };
  }
  const eligibleFilter = { ...filter, username: { $in: usernamesFound } };
  const result = await UserModel.updateMany(eligibleFilter, { $set: { isDemoAccount: true } });
  return {
    ...report,
    matched: result.matchedCount ?? report.matched,
    modified: result.modifiedCount ?? 0,
  };
}

/**
 * Owner-approved labeled enrollment: mark every eligible current account as
 * a flagged demo account AND label it visibly — display name gains a
 * " (Demo)" suffix (idempotent) and the bio states it is a demo account.
 * Old AI bots are always excluded. Requires confirm plus the reviewed
 * eligible count; any mismatch aborts before any write. Denormalized
 * comment/reply display-name snapshots for the labeled usernames are
 * relabeled too so Home, episode comments, and profiles agree.
 */
export async function markAndLabelDemoUsers({ UserModel = User, CommentCollection = null, confirm = false, expectedTotal = null } = {}) {
  const [totalAccounts, accounts] = await Promise.all([
    UserModel.countDocuments({}),
    (async () => { const query = UserModel.find({}); return lean(typeof query?.select === 'function' ? query.select('username email isBot autoCommentExtra isDemoAccount role banUntil displayName bio') : query); })(),
  ]);
  const excludedOldAiBots = accounts.filter((account) => isOldAiBotUser(account));
  const eligible = accounts.filter((account) => !isOldAiBotUser(account));
  const usernames = eligible.map((a) => a.username).filter(Boolean).sort();
  const isLabeled = (a) => a.isDemoAccount === true && /\(demo\)$/i.test(String(a.displayName || '').trim()) && a.bio === DEMO_BIO;
  const report = {
    dryRun: !confirm,
    scope: 'all_current_accounts_labeled',
    totalAccounts,
    eligibleTotal: eligible.length,
    excludedOldAiBotCount: excludedOldAiBots.length,
    excludedOldAiBots: excludedOldAiBots.map((a) => a.username).filter(Boolean).sort(),
    adminAccounts: eligible.filter((a) => a.role === 'admin').length,
    alreadyLabeled: eligible.filter(isLabeled).length,
    toLabel: eligible.filter((a) => !isLabeled(a)).length,
    usernames,
    modified: 0,
    labeled: eligible.filter(isLabeled).length,
    commentSnapshotsModified: 0,
  };
  if (!confirm) return report;
  if (!Number.isFinite(expectedTotal)) return { ...report, aborted: true, reason: 'expected_total_required' };
  if (expectedTotal !== eligible.length) return { ...report, aborted: true, reason: 'account_count_changed_since_dry_run' };
  const ops = eligible.map((a) => ({
    updateOne: {
      filter: { _id: a._id },
      update: { $set: { isDemoAccount: true, displayName: labelDisplayName(a.displayName, a.username), bio: DEMO_BIO } },
    },
  }));
  const result = ops.length ? await UserModel.bulkWrite(ops, { ordered: false }) : { modifiedCount: 0 };
  let commentSnapshotsModified = 0;
  if (CommentCollection && usernames.length) {
    const labelExpr = (path) => ({
      $cond: [
        { $regexMatch: { input: { $ifNull: [path, ''] }, regex: '\\(Demo\\)$', options: 'i' } },
        path,
        { $concat: [{ $ifNull: [path, ''] }, DEMO_LABEL] },
      ],
    });
    const snap = await CommentCollection.updateMany(
      { $or: [{ 'user.username': { $in: usernames } }, { 'replies.user.username': { $in: usernames } }] },
      [{
        $set: {
          'user.displayName': {
            $cond: [{ $in: ['$user.username', usernames] }, labelExpr('$user.displayName'), '$user.displayName'],
          },
          replies: {
            $map: {
              input: { $ifNull: ['$replies', []] },
              as: 'reply',
              in: {
                $mergeObjects: ['$$reply', {
                  user: {
                    $mergeObjects: ['$$reply.user', {
                      displayName: {
                        $cond: [
                          { $in: ['$$reply.user.username', usernames] },
                          labelExpr('$$reply.user.displayName'),
                          '$$reply.user.displayName',
                        ],
                      },
                    }],
                  },
                }],
              },
            },
          },
        },
      }],
    );
    commentSnapshotsModified = snap?.modifiedCount ?? 0;
  }
  const verifyQuery = UserModel.find({ username: { $in: usernames } });
  const after = await lean(typeof verifyQuery?.select === 'function' ? verifyQuery.select('username isDemoAccount displayName bio') : verifyQuery);
  return {
    ...report,
    modified: result.modifiedCount ?? 0,
    labeled: after.filter(isLabeled).length,
    commentSnapshotsModified,
  };
}


if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGO_URI or MONGODB_URI is required');
  const args = parseMarkArgs(process.argv.slice(2));
  await mongoose.connect(uri);
  try { console.log(JSON.stringify(await markDemoUsers(args), null, 2)); }
  finally { await mongoose.disconnect(); }
}
