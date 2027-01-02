// Profile banner: null means "choose automatically" (the frontend picks
// the first saved/watched title's banner). A chosen banner is stored on
// the account so it follows the user to every device and shows on the
// public profile.
export function validateProfileBanner(value) {
  if (value === null) return { ok: true, banner: null };
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, message: 'Invalid profile banner.' };
  }
  const image = typeof value.image === 'string' ? value.image.trim() : '';
  const title = typeof value.title === 'string' ? value.title.trim().slice(0, 200) : '';
  const animeId = value.animeId === undefined || value.animeId === null
    ? ''
    : String(value.animeId).trim().slice(0, 32);
  // Either an https image URL (catalog/own URL) or a small uploaded
  // image the client resized to a data URL (capped so one account
  // cannot bloat the users collection).
  const isHttps = image.length <= 500 && /^https:\/\/[^\s"'<>]+$/i.test(image);
  const isUpload = image.length <= 350000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(image);
  if (!image || (!isHttps && !isUpload)) {
    return { ok: false, message: 'Invalid profile banner image.' };
  }
  if (animeId && !/^[a-zA-Z0-9_-]+$/.test(animeId)) {
    return { ok: false, message: 'Invalid profile banner.' };
  }
  return { ok: true, banner: { animeId, title, image } };
}

// Avatar: a built-in /avatars/... path, an https image URL, or a small
// uploaded image the client center-cropped to a data URL. The upload cap
// is tighter than the banner's because the avatar is copied into comment
// snapshots.
export function validateAvatar(value) {
  if (typeof value !== 'string') return { ok: false, message: 'Invalid avatar.' };
  const avatar = value.trim();
  if (!avatar) return { ok: true, avatar: '' };
  const isBuiltIn = avatar.length <= 300 && /^\/[^\s"'<>]+$/.test(avatar);
  const isHttps = avatar.length <= 500 && /^https:\/\/[^\s"'<>]+$/i.test(avatar);
  const isUpload = avatar.length <= 120000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar);
  if (!isBuiltIn && !isHttps && !isUpload) {
    return { ok: false, message: 'Invalid avatar image.' };
  }
  return { ok: true, avatar };
}
