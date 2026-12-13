/**
 * The app was called `pt` for a while (v0.3.0–v0.3.2) and prefixed its
 * localStorage keys to match. Carry them back to `text.*` once, so open tabs,
 * recents, the web build's settings, and its Dropbox sign-in survive the
 * rename. A `pt.*` value always wins: any `text.*` twin predates it.
 *
 * Imported for its side effect, before anything that reads storage.
 */
for (const key of Object.keys(localStorage)) {
  if (!key.startsWith("pt.")) continue;
  let value = localStorage.getItem(key)!;
  if (key === "pt.config") value = value.replace(/"theme":"pt-(dark|light)"/, '"theme":"text-$1"');
  localStorage.setItem(`text.${key.slice(3)}`, value);
  localStorage.removeItem(key);
}
