/** Window events the web backend sends to the app. Kept apart from the backend
 * so listening for them doesn't load it. */

/** detail: string[] — files that changed on Dropbox */
export const FS_CHANGED = "text:fs-changed";
/** detail: { path, why } — a pasted image Dropbox would not take */
export const UPLOAD_REFUSED = "text:upload-refused";
