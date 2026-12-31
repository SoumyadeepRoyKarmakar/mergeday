export function ignoreRepository(ignore, repo) {
  const normalized = repo.trim().toLowerCase();
  if (!normalized) return [...ignore];
  const existing = ignore.map((name) => name.trim().toLowerCase());
  return existing.includes(normalized) ? [...new Set(existing)] : [...new Set([...existing, normalized])];
}

/** The app was called Holdfast before. Carry its saved settings and token over. */
export function migrateStorage(storage) {
  for (const key of ["settings", "token"]) {
    const old = storage.getItem(`holdfast:${key}`);
    if (old === null) continue;
    if (storage.getItem(`mergeday:${key}`) === null) storage.setItem(`mergeday:${key}`, old);
    storage.removeItem(`holdfast:${key}`);
  }
  // Only cached GitHub answers, which are fetched again when needed.
  const stale = [];
  for (let i = 0; i < storage.length; i++) {
    if (storage.key(i).startsWith("holdfast:etag:")) stale.push(storage.key(i));
  }
  stale.forEach((key) => storage.removeItem(key));
}
