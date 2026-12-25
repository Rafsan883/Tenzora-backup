import mongoose from 'mongoose';

// Mirror of the comment-service schema — allows backend-core to insert
// episode comments directly into the same MongoDB collection.
const realtimeCommentSchema = new mongoose.Schema({
    animeId: { type: String, required: true },
    episodeNumber: { type: String, required: true },
    user: {
        id: { type: String },
        username: { type: String, required: true },
        profileId: { type: String },
        displayName: { type: String },
        avatar: { type: String },
        userFrame: { type: mongoose.Schema.Types.Mixed, default: null },
        userTitle: { type: mongoose.Schema.Types.Mixed, default: null },
        frame: { type: mongoose.Schema.Types.Mixed, default: null },
        title: { type: mongoose.Schema.Types.Mixed, default: null },
        role: { type: String, default: 'user' },
        mana: { type: Number, default: 0 }
    },
    content: { type: String, required: true, maxlength: 3000 },
    likes: { type: Number, default: 0 },
    dislikes: { type: Number, default: 0 },
    likedBy: [{ type: String }],
    dislikedBy: [{ type: String }],
    isPinned: { type: Boolean, default: false },
    isDeleted: { type: Boolean, default: false },
    bannedByRole: { type: String, default: null },
    bannedReason: { type: String, default: null },
    isSpoiler: { type: Boolean, default: false },
    reportCount: { type: Number, default: 0 },
    reports: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Report' }],
    replies: [{
        user: {
            id: { type: String },
            username: { type: String, required: true },
            profileId: { type: String },
            displayName: { type: String },
            avatar: { type: String },
            userFrame: { type: mongoose.Schema.Types.Mixed, default: null },
            userTitle: { type: mongoose.Schema.Types.Mixed, default: null },
            frame: { type: mongoose.Schema.Types.Mixed, default: null },
            title: { type: mongoose.Schema.Types.Mixed, default: null },
            role: { type: String, default: 'user' },
            mana: { type: Number, default: 0 }
        },
        content: { type: String, required: true, maxlength: 3000 },
        replyToId: { type: String, default: null },
        likes: { type: Number, default: 0 },
        dislikes: { type: Number, default: 0 },
        likedBy: [{ type: String }],
        dislikedBy: [{ type: String }],
        isDeleted: { type: Boolean, default: false },
        bannedByRole: { type: String, default: null },
        bannedReason: { type: String, default: null },
        isSpoiler: { type: Boolean, default: false },
        reportCount: { type: Number, default: 0 },
        reports: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Report' }],
        createdAt: { type: Date, default: Date.now }
    }]
}, { timestamps: true });

realtimeCommentSchema.index({ animeId: 1, episodeNumber: 1, createdAt: -1 });

// Use the same collection name as the comment-service ('realtimecomments')
const RealtimeComment = mongoose.model('RealtimeComment', realtimeCommentSchema);
export default RealtimeComment;
