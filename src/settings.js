export function ignoreRepository(ignore, repo) {
  const normalized = repo.trim().toLowerCase();
  if (!normalized) return [...ignore];
  const existing = ignore.map((name) => name.trim().toLowerCase());
  return existing.includes(normalized) ? [...new Set(existing)] : [...new Set([...existing, normalized])];
}
