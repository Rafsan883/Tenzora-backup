// Owner main-admin exemption from the demo pool (2027-01-01).
// The owner's MAIN admin account is a real account, not a demo account:
// it must not carry the "(Demo)" label, must not be in the auto-comment
// pool, and its display name must be freely editable like any real user.
// Other demo-flagged accounts stay labeled and in the pool; their base
// name remains freely editable, with ensureDemoLabel() keeping the
// " (Demo)" suffix on whatever base name they choose.

export const DEMO_BIO = 'Demo account for TenZora testing.';

export function stripDemoSuffix(name) {
  return String(name || '').replace(/\s*\(demo\)\s*$/i, '').trim();
}

/**
 * Dry-run (default) or apply the exemption for the named account(s).
 * Only accounts with role 'admin' are eligible; anything else is refused
 * so this can never unmark ordinary demo-pool accounts.
 * deps: { users, comments } Mongo collections (users on main cluster,
 * realtimecomments on the comments split cluster).
 */
export async function unmarkMainAdmin(deps, { usernames = [], confirm = false } = {}) {
  const { users, comments } = deps;
  const poolBefore = await users.countDocuments({ isDemoAccount: true });
  const admins = await users
    .find({ role: 'admin' }, { projection: { username: 1, displayName: 1, role: 1, isDemoAccount: 1 } })
    .toArray();
  const report = {
    dryRun: confirm !== true,
    poolBefore,
    admins: admins.map((a) => ({
      username: a.username,
      displayName: a.displayName,
      isDemoAccount: a.isDemoAccount === true,
    })),
    changed: [],
    refused: [],
  };
  for (const username of usernames) {
    const user = await users.findOne({ username });
    if (!user) { report.refused.push({ username, reason: 'not_found' }); continue; }
    if (user.role !== 'admin') { report.refused.push({ username, reason: 'not_admin' }); continue; }
    const before = { displayName: user.displayName, isDemoAccount: user.isDemoAccount === true, bio: user.bio || '' };
    const after = {
      displayName: stripDemoSuffix(user.displayName) || user.username,
      isDemoAccount: false,
      bio: user.bio === DEMO_BIO ? '' : (user.bio || ''),
    };
    if (confirm === true) {
      await users.updateOne(
        { _id: user._id },
        { $set: { isDemoAccount: false, displayName: after.displayName, bio: after.bio } },
      );
      // Sync denormalized comment snapshots for this account only.
      if (comments) {
        await comments.updateMany(
          { 'user.username': username },
          { $set: { 'user.displayName': after.displayName } },
        );
      }
    }
    report.changed.push({ username, before, after });
  }
  report.poolAfter = confirm === true
    ? await users.countDocuments({ isDemoAccount: true })
    : poolBefore - report.changed.filter((c) => c.before.isDemoAccount).length;
  return report;
}
