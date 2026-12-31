import mongoose from 'mongoose';
import User from '../src/models/User.js';
import AIBot from '../src/models/AIBot.js';
import RealtimeComment from '../src/models/RealtimeComment.js';
import CommunityPost from '../src/models/CommunityPost.js';
import CommunityComment from '../src/models/CommunityComment.js';
import { OLD_AI_BOT_RENAMES, oldUsernameVariants } from '../src/data/botRenameMap.js';

const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentionPattern = (username) => new RegExp(`@${escapeRegExp(username)}(?![A-Za-z0-9_])`, 'gi');

async function findAll(Model, filter) {
  const query = Model.find(filter);
  if (typeof query?.lean === 'function') return query.lean();
  // Native driver collections return a FindCursor (no lean/then/iterator).
  if (typeof query?.toArray === 'function') return query.toArray();
  return query;
}
async function count(Model, filter) {
  if (typeof Model.countDocuments === 'function') return Model.countDocuments(filter);
  return (await findAll(Model, filter)).length;
}
async function updateMany(Model, filter, update, options) {
  if (typeof Model.updateMany !== 'function') return { matchedCount: 0, modifiedCount: 0 };
  return Model.updateMany(filter, update, options);
}

/**
 * Dry-run by default. Renames the legacy 20 AI-bot accounts in place:
 * MongoDB _id/profileId/Mana/history are preserved; only username,
 * displayName, avatar, bio and denormalized copies change.
 *
 * Order: keep OLD_AI_BOT_ENABLED=false, deploy code containing
 * botRenameMap.js + new botProfiles + the initializeBots guard (it skips
 * while old usernames exist instead of duplicating), run this script
 * dry-run, review the mapping/collisions, then --confirm. Only after the
 * rename verifies may the old system be re-enabled.
 * CommunityPost/CommunityComment authors are ObjectIds (populated), so
 * they follow the User rename automatically.
 */
export async function renameOldAiBots({
  UserModel = User, AIBotModel = AIBot, CommentModel = RealtimeComment,
  PostModel = CommunityPost, CommunityCommentModel = CommunityComment,
  GlobalChatModel = null, NotificationModel = null, StateModel = null,
  confirm = false, renames = OLD_AI_BOT_RENAMES,
} = {}) {
  const report = {
    dryRun: !confirm, mapping: [], collisions: [], missing: [],
    alreadyRenamed: [], modified: { users: 0, aiBots: 0, realtimeComments: 0, communityMentions: 0 },
  };
  for (const entry of renames) {
    const [oldUser, newUser, oldBot, newBot] = await Promise.all([
      UserModel.findOne({ username: entry.oldUsername }),
      UserModel.findOne({ username: entry.username }),
      AIBotModel.findOne({ username: { $in: oldUsernameVariants(entry) } }),
      AIBotModel.findOne({ username: entry.username }),
    ]);
    const item = {
      oldUsername: entry.oldUsername, username: entry.username,
      displayName: entry.displayName, bio: entry.bio, avatar: entry.avatar,
      userFound: Boolean(oldUser || newUser), aiBotFound: Boolean(oldBot || newBot),
      realtimeComments: await count(CommentModel, {
        $or: [
          { 'user.username': entry.oldUsername },
          { 'replies.user.username': entry.oldUsername },
          { likedBy: entry.oldUsername },
          { dislikedBy: entry.oldUsername },
          { 'autoLikes.username': entry.oldUsername },
          { 'replies.dislikedBy': entry.oldUsername },
        ],
      }),
    };
    report.mapping.push(item);
    const newUserIsBot = Boolean(newUser && /@tenzora-bot\.online$/i.test(newUser.email || '') && !newUser.autoCommentExtra);
    const oldUserIsBot = Boolean(oldUser && /@tenzora-bot\.online$/i.test(oldUser.email || '') && !oldUser.autoCommentExtra);
    if (oldUser && !oldUserIsBot && !oldBot) report.collisions.push({ username: entry.oldUsername, kind: 'old_username_genuine' });
    if (newUser && oldUser && String(newUser._id) !== String(oldUser._id)) report.collisions.push({ username: entry.username, kind: 'user' });
    if (newUser && !newUserIsBot) report.collisions.push({ username: entry.username, kind: 'new_username_genuine' });
    if (newBot && oldBot && String(newBot._id) !== String(oldBot._id)) report.collisions.push({ username: entry.username, kind: 'aiBot' });
    if (!oldUser && !newUser && !oldBot && !newBot) report.missing.push(entry.oldUsername);
    if (!oldUser && (newUserIsBot || newBot)) report.alreadyRenamed.push(entry.username);
    item.verified = Boolean(oldUserIsBot || oldBot || newUserIsBot || newBot);
  }
  if (!confirm || report.collisions.length) {
    return { ...report, aborted: Boolean(confirm && report.collisions.length), reason: report.collisions.length ? 'username_collision' : undefined };
  }

  for (const entry of renames) {
    const item = report.mapping.find((row) => row.oldUsername === entry.oldUsername);
    if (!item?.verified) continue; // never attribute history to an unverified/genuine name
    const profile = {
      username: entry.username, displayName: entry.displayName,
      avatar: entry.avatar, bio: entry.bio,
    };
    const userResult = await updateMany(UserModel,
      { username: { $in: [...oldUsernameVariants(entry), entry.username] }, $or: [{ isBot: true }, { email: /@tenzora-bot\.online$/i }] },
      { $set: profile });
    report.modified.users += userResult.modifiedCount || 0;
    const botResult = await updateMany(AIBotModel,
      { username: { $in: [...oldUsernameVariants(entry), entry.username] } },
      { $set: { ...profile, persona: entry.persona, favoriteCategories: entry.favoriteCategories } });
    report.modified.aiBots += botResult.modifiedCount || 0;

    const identity = {
      'user.username': entry.username,
      'user.displayName': entry.displayName,
      'user.avatar': entry.avatar,
    };
    let result = await updateMany(CommentModel, { 'user.username': entry.oldUsername }, { $set: identity });
    report.modified.realtimeComments += result.modifiedCount || 0;
    result = await updateMany(CommentModel,
      { 'replies.user.username': entry.oldUsername },
      { $set: {
        'replies.$[reply].user.username': entry.username,
        'replies.$[reply].user.displayName': entry.displayName,
        'replies.$[reply].user.avatar': entry.avatar,
      } },
      { arrayFilters: [{ 'reply.user.username': entry.oldUsername }] });
    report.modified.realtimeComments += result.modifiedCount || 0;
    for (const field of ['likedBy', 'dislikedBy']) {
      result = await updateMany(CommentModel,
        { [field]: entry.oldUsername },
        { $set: { [`${field}.$[entry]`]: entry.username } },
        { arrayFilters: [{ entry: entry.oldUsername }] });
      report.modified.realtimeComments += result.modifiedCount || 0;
    }
    result = await updateMany(CommentModel,
      { 'autoLikes.username': entry.oldUsername },
      { $set: { 'autoLikes.$[like].username': entry.username } },
      { arrayFilters: [{ 'like.username': entry.oldUsername }] });
    report.modified.realtimeComments += result.modifiedCount || 0;
    for (const field of ['likedBy', 'dislikedBy']) {
      result = await updateMany(CommentModel,
        { [`replies.${field}`]: entry.oldUsername },
        { $set: { [`replies.$[].${field}.$[entry]`]: entry.username } },
        { arrayFilters: [{ entry: entry.oldUsername }] });
      report.modified.realtimeComments += result.modifiedCount || 0;
    }

    // @mentions in free text (episode + community). Content is rewritten
    // only where the exact old @username token appears.
    for (const Model of [CommentModel, PostModel, CommunityCommentModel]) {
      const docs = await findAll(Model, Model === CommentModel
        ? { $or: [{ content: mentionPattern(entry.oldUsername) }, { 'replies.content': mentionPattern(entry.oldUsername) }] }
        : { content: mentionPattern(entry.oldUsername) });
      for (const doc of docs) {
        const patch = {};
        const content = String(doc.content || '').replace(mentionPattern(entry.oldUsername), `@${entry.username}`);
        if (content !== doc.content) patch.content = content;
        if (Object.keys(patch).length) {
          await updateMany(Model, { _id: doc._id }, { $set: patch });
          report.modified.communityMentions += 1;
        }
        if (Array.isArray(doc.replies)) {
          const replyContents = [...new Set(doc.replies.map((reply) => reply.content).filter((content) => content && mentionPattern(entry.oldUsername).test(content)))];
          for (const content of replyContents) {
            await updateMany(Model,
              { _id: doc._id, 'replies.content': content },
              { $set: { 'replies.$[reply].content': String(content).replace(mentionPattern(entry.oldUsername), `@${entry.username}`) } },
              { arrayFilters: [{ 'reply.content': content }] });
            report.modified.communityMentions += 1;
          }
        }
      }
      const titled = Model === PostModel ? await findAll(Model, { title: mentionPattern(entry.oldUsername) }) : [];
      for (const doc of titled) {
        const title = String(doc.title).replace(mentionPattern(entry.oldUsername), `@${entry.username}`);
        if (title !== doc.title) {
          await updateMany(Model, { _id: doc._id }, { $set: { title } });
          report.modified.communityMentions += 1;
        }
      }
    }
    if (GlobalChatModel) {
      await updateMany(GlobalChatModel, { username: entry.oldUsername }, { $set: { username: entry.username, displayName: entry.displayName, avatar: entry.avatar } });
      await updateMany(GlobalChatModel, { 'replyTo.username': entry.oldUsername }, { $set: { 'replyTo.username': entry.username, 'replyTo.displayName': entry.displayName } });
      const chatDocs = await findAll(GlobalChatModel, { text: mentionPattern(entry.oldUsername) });
      for (const doc of chatDocs) {
        const text = String(doc.text || '').replace(mentionPattern(entry.oldUsername), `@${entry.username}`);
        if (text !== doc.text) await updateMany(GlobalChatModel, { _id: doc._id }, { $set: { text } });
      }
    }
    if (StateModel) await updateMany(StateModel, { lastUsername: entry.oldUsername }, { $set: { lastUsername: entry.username } });
    if (NotificationModel) {
      const docs = await findAll(NotificationModel, { $or: [{ title: mentionPattern(entry.oldUsername) }, { message: mentionPattern(entry.oldUsername) }] });
      for (const doc of docs) {
        const patch = {};
        if (doc.title) patch.title = String(doc.title).replace(mentionPattern(entry.oldUsername), `@${entry.username}`);
        if (doc.message) patch.message = String(doc.message).replace(mentionPattern(entry.oldUsername), `@${entry.username}`);
        if (Object.keys(patch).length) await updateMany(NotificationModel, { _id: doc._id }, { $set: patch });
      }
    }
  }
  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGO_URI or MONGODB_URI is required');
  const confirm = process.argv.includes('--confirm') || process.env.OLD_AI_BOT_RENAME_CONFIRM === 'true';
  await mongoose.connect(uri);
  try { console.log(JSON.stringify(await renameOldAiBots({ confirm, GlobalChatModel: mongoose.connection.collection('globalchats'), NotificationModel: mongoose.connection.collection('notifications'), StateModel: mongoose.connection.collection('autocommentstates') }), null, 2)); }
  finally { await mongoose.disconnect(); }
}
