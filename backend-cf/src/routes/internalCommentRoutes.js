// Internal comment endpoints for the native hibernation comment Worker
// (2026-12-25 DO duration fix). Logic ported 1:1 from
// comment-service/server.js socket handlers; broadcasts are returned to
// the comment DO which fans them out over hibernating WebSockets.
// Secret-gated: only the comment Worker (INTERNAL_SERVICE_SECRET) may call.
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { timingSafeEqual } from 'node:crypto';
import RealtimeComment from '../models/RealtimeComment.js';
import { awardCommentMana } from '../services/manaService.js';

const router = express.Router();
const Comment = RealtimeComment;
const Report = mongoose.models.Report || mongoose.model('Report', new mongoose.Schema({
    targetId: { type: String, required: true },
    targetType: { type: String, enum: ['Comment', 'Reply'], required: true },
    reportedBy: { type: String, required: true },
    reason: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
}));

function sameSecret(left, right) {
    if (!left || !right) return false;
    const a = Buffer.from(String(left));
    const b = Buffer.from(String(right));
    return a.length === b.length && timingSafeEqual(a, b);
}
router.use((req, res, next) => {
    const configured = process.env.INTERNAL_SERVICE_SECRET || '';
    const auth = req.get('authorization') || '';
    const supplied = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!sameSecret(configured, supplied)) {
        return res.status(401).json({ error: 'Internal authorization required' });
    }
    return next();
});

const getLatestUser = async (userId) => mongoose.connection.collection('users')
    .findOne({ _id: new mongoose.Types.ObjectId(String(userId)) });

const enrichCommentMana = async (comments) => {
    try {
        const ids = new Set();
        for (const c of comments) {
            if (c.user?.id) ids.add(String(c.user.id));
            for (const r of c.replies || []) if (r.user?.id) ids.add(String(r.user.id));
        }
        if (!ids.size) return comments;
        const objectIds = [...ids].filter((id) => mongoose.Types.ObjectId.isValid(id))
            .map((id) => new mongoose.Types.ObjectId(id));
        const users = await mongoose.connection.collection('users')
            .find({ _id: { $in: objectIds } }, { projection: { mana: 1 } }).toArray();
        const manaById = new Map(users.map((u) => [String(u._id),
            Math.max(0, Math.floor(Number(u.mana) || 0))]));
        return comments.map((c) => {
            const obj = typeof c.toObject === 'function' ? c.toObject() : c;
            if (obj.user?.id && manaById.has(String(obj.user.id))) obj.user.mana = manaById.get(String(obj.user.id));
            for (const r of obj.replies || []) {
                if (r.user?.id && manaById.has(String(r.user.id))) r.user.mana = manaById.get(String(r.user.id));
            }
            return obj;
        });
    } catch { return comments; }
};

router.get('/comments', async (req, res) => {
    try {
        const { animeId, episodeNumber } = req.query;
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 50));
        if (!animeId || !episodeNumber) return res.status(400).json({ error: 'Missing parameters' });
        const comments = await Comment.find({ animeId, episodeNumber, isDeleted: false })
            .sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit);
        return res.json(await enrichCommentMana(comments));
    } catch (err) { return res.status(500).json({ error: err.message }); }
});

router.get('/recent-comments', async (req, res) => {
    try {
        const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 15));
        const comments = await Comment.find({ isDeleted: false })
            .sort({ createdAt: -1 }).limit(limit);
        return res.json(await enrichCommentMana(comments));
    } catch (err) { return res.status(500).json({ error: err.message }); }
});

async function authenticate(token) {
    if (!token || token === 'null' || token === 'undefined') return { user: null, jwtError: 'No token' };
    try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const userDoc = await mongoose.connection.collection('users')
            .findOne({ _id: new mongoose.Types.ObjectId(decoded.id) });
        if (!userDoc || userDoc.isBot || (decoded.ver || 0) !== (userDoc.tokenVersion || 0)) {
            throw new Error('Session expired');
        }
        if (userDoc.banUntil && new Date(userDoc.banUntil) > new Date()) {
            return { user: { ...userDoc, id: String(userDoc._id) }, banned: true };
        }
        return { user: { ...userDoc, id: String(userDoc._id) } };
    } catch (err) { return { user: null, jwtError: err.message }; }
}

function authorFields(user, latestUser) {
    const finalUsername = latestUser.username || user.username;
    const frame = latestUser.userFrame ?? latestUser.frame ?? null;
    const title = latestUser.userTitle ?? latestUser.title ?? null;
    return {
        id: user.id,
        username: finalUsername,
        profileId: latestUser.profileId || user.profileId,
        displayName: user.displayName || finalUsername,
        avatar: latestUser.avatar
            || `https://ui-avatars.com/api/?name=${encodeURIComponent(finalUsername)}&background=random&color=fff`,
        userFrame: frame, userTitle: title, frame, title,
        role: user.role || 'user',
        mana: Math.max(0, Math.floor(Number(latestUser.mana) || 0)),
    };
}
function refreshDecorations(target, broadcastUser, fallbackAvatar) {
    const frame = broadcastUser.userFrame ?? broadcastUser.frame ?? null;
    const title = broadcastUser.userTitle ?? broadcastUser.title ?? null;
    target.user = { ...target.user,
        mana: Math.max(0, Math.floor(Number(broadcastUser.mana) || 0)),
        avatar: broadcastUser.avatar || fallbackAvatar,
        userFrame: frame, userTitle: title, frame, title };
}
const room = (data) => `${data.animeId}:${data.episodeNumber}`;
const bc = (rm, event, data) => ({ room: rm, event, data });

const handlers = {
    async post_comment(user, data, auth) {
        if (!user) return { error: `Auth Error: ${auth.jwtError || 'No token'}. Please log out and log back in.` };
        if (user.banUntil && new Date(user.banUntil) > new Date()) {
            return { error: `You are banned from commenting until ${new Date(user.banUntil).toLocaleString()}` };
        }
        const { animeId, episodeNumber, content } = data;
        const latestUser = await getLatestUser(user.id);
        if (!latestUser) return { error: 'User account could not be found.' };
        const author = authorFields(user, latestUser);
        const newComment = new Comment({ animeId, episodeNumber, user: author, content });
        await newComment.save();
        awardCommentMana({ userId: user._id, commentId: newComment._id }).catch(() => {});
        const broadcastUser = await getLatestUser(user.id);
        if (!broadcastUser) return { error: 'User account could not be found.' };
        const broadcastComment = newComment.toObject();
        refreshDecorations(broadcastComment, broadcastUser, author.avatar);
        return { ack: { success: true, comment: broadcastComment },
            broadcasts: [bc(room(data), 'new_comment', broadcastComment),
                bc(null, 'global_new_comment', broadcastComment)] };
    },
    async post_reply(user, data, auth) {
        if (!user) return { error: `Auth Error: ${auth.jwtError || 'No token'}. Please log out and log back in.` };
        if (user.banUntil && new Date(user.banUntil) > new Date()) {
            return { error: `You are banned from replying until ${new Date(user.banUntil).toLocaleString()}` };
        }
        const { commentId, animeId, episodeNumber, content, replyToId } = data;
        const comment = await Comment.findById(commentId);
        if (!comment || comment.isDeleted) return { error: 'Comment not found' };
        const latestUser = await getLatestUser(user.id);
        if (!latestUser) return { error: 'User account could not be found.' };
        const author = authorFields(user, latestUser);
        comment.replies.push({ user: author, content, replyToId: replyToId || null });
        await comment.save();
        const insertedReply = comment.replies[comment.replies.length - 1];
        if (insertedReply?._id) {
            awardCommentMana({ userId: user._id, commentId: insertedReply._id }).catch(() => {});
        }
        const broadcastUser = await getLatestUser(user.id);
        if (!broadcastUser) return { error: 'User account could not be found.' };
        const broadcastComment = comment.toObject();
        const broadcastReply = broadcastComment.replies?.[broadcastComment.replies.length - 1];
        if (broadcastReply) refreshDecorations(broadcastReply, broadcastUser, author.avatar);
        try {
            const savedReply = comment.replies[comment.replies.length - 1];
            let targetUsername = null;
            if (replyToId) {
                const parentReply = comment.replies.find((r) => r._id.toString() === replyToId);
                if (parentReply) targetUsername = parentReply.user.username;
            }
            if (!targetUsername) targetUsername = comment.user.username;
            if (targetUsername && targetUsername !== author.username) {
                const targetUser = await mongoose.connection.collection('users')
                    .findOne({ username: targetUsername });
                if (targetUser) {
                    const senderName = user.displayName || author.profileId || author.username;
                    await mongoose.connection.collection('notifications').insertOne({
                        user: targetUser._id,
                        title: `${senderName} replied to your comment`,
                        message: content.length > 80 ? `${content.substring(0, 80)}...` : content,
                        type: 'REPLY',
                        targetUrl: `/watch/${animeId}?ep=${episodeNumber}#comment-${savedReply._id}`,
                        animeId, episode: parseInt(episodeNumber) || null,
                        isRead: false, isHidden: false, createdAt: new Date(),
                    });
                }
            }
        } catch { /* notification non-fatal, parity */ }
        return { ack: { success: true },
            broadcasts: [bc(room(data), 'update_comment', broadcastComment)] };
    },
    async vote_comment(user, data) {
        if (!user) return { error: 'Unauthorized. Please login.' };
        const { commentId, action } = data;
        const comment = await Comment.findById(commentId);
        if (!comment || comment.isDeleted) return { error: 'Comment not found' };
        const username = user.username;
        const liked = comment.likedBy.includes(username);
        const disliked = comment.dislikedBy.includes(username);
        if (action === 'like') {
            if (liked) { comment.likedBy = comment.likedBy.filter((u) => u !== username); comment.likes = Math.max(0, comment.likes - 1); }
            else { comment.likedBy.push(username); comment.likes += 1;
                if (disliked) { comment.dislikedBy = comment.dislikedBy.filter((u) => u !== username); comment.dislikes = Math.max(0, comment.dislikes - 1); } }
        } else if (action === 'dislike') {
            if (disliked) { comment.dislikedBy = comment.dislikedBy.filter((u) => u !== username); comment.dislikes = Math.max(0, comment.dislikes - 1); }
            else { comment.dislikedBy.push(username); comment.dislikes += 1;
                if (liked) { comment.likedBy = comment.likedBy.filter((u) => u !== username); comment.likes = Math.max(0, comment.likes - 1); } }
        }
        await comment.save();
        return { ack: { success: true }, broadcasts: [bc(room(data), 'update_comment', {
            _id: comment._id, likes: comment.likes, dislikes: comment.dislikes,
            likedBy: comment.likedBy, dislikedBy: comment.dislikedBy })] };
    },
    async vote_reply(user, data) {
        if (!user) return { error: 'Unauthorized. Please login.' };
        const { commentId, replyId, action } = data;
        const comment = await Comment.findById(commentId);
        if (!comment || comment.isDeleted) return { error: 'Comment not found' };
        const reply = comment.replies.id(replyId);
        if (!reply) return { error: 'Reply not found' };
        const username = user.username;
        const liked = reply.likedBy?.includes(username);
        const disliked = reply.dislikedBy?.includes(username);
        if (action === 'like') {
            if (liked) { reply.likedBy = reply.likedBy.filter((u) => u !== username); reply.likes = Math.max(0, (reply.likes || 0) - 1); }
            else { reply.likedBy.push(username); reply.likes = (reply.likes || 0) + 1;
                if (disliked) { reply.dislikedBy = reply.dislikedBy.filter((u) => u !== username); reply.dislikes = Math.max(0, (reply.dislikes || 0) - 1); } }
        } else if (action === 'dislike') {
            if (disliked) { reply.dislikedBy = reply.dislikedBy.filter((u) => u !== username); reply.dislikes = Math.max(0, (reply.dislikes || 0) - 1); }
            else { reply.dislikedBy.push(username); reply.dislikes = (reply.dislikes || 0) + 1;
                if (liked) { reply.likedBy = reply.likedBy.filter((u) => u !== username); reply.likes = Math.max(0, (reply.likes || 0) - 1); } }
        }
        await comment.save();
        return { ack: { success: true },
            broadcasts: [bc(room(data), 'update_comment', comment.toObject())] };
    },
    async delete_comment(user, data) {
        if (!user) return { error: 'Unauthorized' };
        const comment = await Comment.findById(data.commentId);
        if (!comment) return { error: 'Comment not found' };
        if (!(comment.user.id ? comment.user.id === user.id : comment.user.username === user.username)
            && user.role !== 'admin' && user.role !== 'moderator') {
            return { error: 'Unauthorized to delete this comment' };
        }
        comment.isDeleted = true; await comment.save();
        return { ack: { success: true },
            broadcasts: [bc(room(data), 'update_comment', comment.toObject())] };
    },
    async edit_comment(user, data) {
        if (!user) return { error: 'Unauthorized' };
        const comment = await Comment.findById(data.commentId);
        if (!comment) return { error: 'Comment not found' };
        if (!(comment.user.id ? comment.user.id === user.id : comment.user.username === user.username)) {
            return { error: 'Unauthorized' };
        }
        comment.content = data.content; await comment.save();
        return { ack: { success: true },
            broadcasts: [bc(room(data), 'update_comment', comment.toObject())] };
    },
    async pin_comment(user, data) {
        if (!user || (user.role !== 'admin' && user.role !== 'moderator')) {
            return { error: 'Unauthorized: Admins and Moderators only' };
        }
        const comment = await Comment.findById(data.commentId);
        if (!comment) return { error: 'Comment not found' };
        comment.isPinned = !comment.isPinned; await comment.save();
        return { ack: { success: true, isPinned: comment.isPinned },
            broadcasts: [bc(room(data), 'update_comment', comment.toObject())] };
    },
    async delete_reply(user, data) {
        if (!user) return { error: 'Unauthorized' };
        const comment = await Comment.findById(data.commentId);
        if (!comment) return { error: 'Comment not found' };
        const reply = comment.replies.id(data.replyId);
        if (!reply) return { error: 'Reply not found' };
        if (!(reply.user.id ? reply.user.id === user.id : reply.user.username === user.username)
            && user.role !== 'admin' && user.role !== 'moderator') {
            return { error: 'Unauthorized to delete this reply' };
        }
        reply.isDeleted = true; await comment.save();
        return { ack: { success: true },
            broadcasts: [bc(room(data), 'update_comment', comment.toObject())] };
    },
    async edit_reply(user, data) {
        if (!user) return { error: 'Unauthorized' };
        const comment = await Comment.findById(data.commentId);
        if (!comment) return { error: 'Comment not found' };
        const reply = comment.replies.id(data.replyId);
        if (!reply) return { error: 'Reply not found' };
        if (!(reply.user.id ? reply.user.id === user.id : reply.user.username === user.username)) {
            return { error: 'Unauthorized' };
        }
        reply.content = data.content; await comment.save();
        return { ack: { success: true },
            broadcasts: [bc(room(data), 'update_comment', comment.toObject())] };
    },
    async report_comment(user, data) {
        if (!user) return { error: 'Auth Error: You must be logged in to report.' };
        const { targetId, targetType, reason, animeId, episodeNumber, commentId } = data;
        const existingReport = await Report.findOne({ targetId, reportedBy: user.id });
        if (existingReport) return { error: 'You have already reported this item.' };
        const report = new Report({ targetId, targetType, reportedBy: user.id, reason });
        await report.save();
        let mainComment = null; let targetItem = null; let targetUsername = null;
        if (targetType === 'Comment') {
            mainComment = await Comment.findById(targetId);
            targetItem = mainComment;
            if (mainComment) targetUsername = mainComment.user.username;
        } else if (targetType === 'Reply') {
            mainComment = await Comment.findById(commentId);
            if (mainComment) {
                targetItem = mainComment.replies.id(targetId);
                if (targetItem) targetUsername = targetItem.user.username;
            }
        }
        if (!targetItem || !mainComment) return { error: 'Item not found.' };
        targetItem.reportCount += 1;
        targetItem.reports.push(report._id);
        const THRESHOLD = 10;
        if (targetItem.reportCount >= THRESHOLD && !targetItem.bannedByRole) {
            let isTargetAdminOrMod = false;
            if (targetUsername) {
                const targetUser = await mongoose.connection.collection('users')
                    .findOne({ username: targetUsername });
                isTargetAdminOrMod = targetUser
                    && (targetUser.role === 'admin' || targetUser.role === 'moderator');
            }
            if (!isTargetAdminOrMod && (reason === 'Abuse or Harassment' || reason === 'Spam or Misleading')) {
                targetItem.bannedByRole = 'system (reports)';
                targetItem.bannedReason = `Auto-restricted due to multiple reports (${reason})`;
                if (targetUsername) {
                    const banDays = reason === 'Abuse or Harassment' ? 7 : 1;
                    const banUntil = new Date(Date.now() + banDays * 24 * 60 * 60 * 1000);
                    await mongoose.connection.collection('users').updateOne(
                        { username: targetUsername },
                        { $set: { banUntil, bannedByRole: 'system (reports)' } });
                }
            } else if (reason === 'Contains Spoilers') {
                targetItem.isSpoiler = true;
            }
        }
        await mainComment.save();
        return { ack: { success: true }, broadcasts: (animeId && episodeNumber)
            ? [bc(room(data), 'update_comment', mainComment.toObject())] : [] };
    },
    async admin_ban_user(user, data) {
        if (!user || (user.role !== 'admin' && user.role !== 'moderator')) {
            return { error: 'Auth Error: You do not have permission to ban users.' };
        }
        const { targetUsername, durationHours, commentId, replyId, reason } = data;
        if (!targetUsername || !durationHours) return { error: 'Missing target user or duration.' };
        const targetUser = await mongoose.connection.collection('users')
            .findOne({ username: targetUsername });
        if (targetUser && (targetUser.role === 'admin' || targetUser.role === 'moderator')) {
            return { error: 'Auth Error: Cannot ban an admin or moderator.' };
        }
        const banUntil = new Date(Date.now() + durationHours * 60 * 60 * 1000);
        const result = await mongoose.connection.collection('users').updateOne(
            { username: targetUsername }, { $set: { banUntil, bannedByRole: user.role } });
        if (result.matchedCount === 0) return { error: 'User not found.' };
        const broadcasts = [];
        if (commentId) {
            const comment = await Comment.findById(commentId);
            if (comment) {
                if (replyId) {
                    const reply = comment.replies.id(replyId);
                    if (reply) {
                        reply.isDeleted = false;
                        reply.bannedByRole = user.role;
                        reply.bannedReason = reason || 'Violation of community guidelines';
                    }
                } else {
                    comment.isDeleted = false;
                    comment.bannedByRole = user.role;
                    comment.bannedReason = reason || 'Violation of community guidelines';
                }
                await comment.save();
                if (data.animeId && data.episodeNumber) {
                    broadcasts.push(bc(room(data), 'update_comment', comment.toObject()));
                }
            }
        }
        return { ack: { success: true,
            message: `User ${targetUsername} has been banned for ${durationHours} hours.` }, broadcasts };
    },
};

router.post('/event', async (req, res) => {
    try {
        const { event, data, token } = req.body || {};
        if (!handlers[event] || !data || typeof data !== 'object' || Array.isArray(data)) {
            return res.json({ error: 'Invalid event payload' });
        }
        const auth = await authenticate(token);
        const result = await handlers[event](auth.user, data, auth);
        return res.json(result);
    } catch (err) {
        return res.json({ error: err.message || 'Failed to process event.' });
    }
});

export default router;
