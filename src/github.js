// A small GitHub REST client that works in the browser and in Node 18+.
//
// It sends conditional requests (If-None-Match) from a local ETag cache, so
// refreshing a page that has not changed costs nothing against the rate limit.

const API = "https://api.github.com";

export class GitHubError extends Error {
  constructor(message, { status = 0, resetAt = null, kind = "http" } = {}) {
    super(message);
    this.name = "GitHubError";
    this.status = status;
    this.resetAt = resetAt;
    this.kind = kind;
  }
}

/** In-memory cache with the same shape as the browser one. */
export function memoryCache() {
  const map = new Map();
  return { get: (k) => map.get(k) || null, set: (k, v) => map.set(k, v) };
}

/** A localStorage-backed cache that drops old entries when space runs out. */
export function storageCache(storage, prefix = "mergeday:etag:", limit = 400) {
  const indexKey = `${prefix}index`;
  const readIndex = () => {
    try { return JSON.parse(storage.getItem(indexKey) || "[]"); } catch { return []; }
  };
  return {
    get(key) {
      try { return JSON.parse(storage.getItem(prefix + key) || "null"); } catch { return null; }
    },
    set(key, value) {
      const index = readIndex().filter((k) => k !== key);
      index.push(key);
      while (index.length > limit) storage.removeItem(prefix + index.shift());
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          storage.setItem(prefix + key, JSON.stringify(value));
          storage.setItem(indexKey, JSON.stringify(index));
          return;
        } catch {
          const oldest = index.splice(0, Math.ceil(index.length / 4));
          oldest.forEach((k) => storage.removeItem(prefix + k));
        }
      }
    },
  };
}

export class GitHub {
  constructor({ token = "", fetchImpl = globalThis.fetch, cache = memoryCache() } = {}) {
    this.token = token;
    // Browsers refuse fetch() called as a method of another object, so wrap it.
    this.fetch = (url, init) => fetchImpl(url, init);
    this.cache = cache;
    this.rate = { core: null, search: null };
  }

  async get(path) {
    const url = path.startsWith("http") ? path : API + path;
    const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const cacheKey = `${this.token ? "a" : "p"}:${url}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.etag) headers["If-None-Match"] = cached.etag;

    let response;
    try {
      response = await this.fetch(url, { headers });
    } catch {
      throw new GitHubError("Could not reach GitHub. Check your connection and try again.", { kind: "network" });
    }
    this.#trackRate(response);

    if (response.status === 304 && cached) return cached.body;
    if (response.ok) {
      const body = await response.json();
      const etag = response.headers.get("etag");
      if (etag) this.cache.set(cacheKey, { etag, body });
      return body;
    }

    const remaining = response.headers.get("x-ratelimit-remaining");
    const reset = Number(response.headers.get("x-ratelimit-reset"));
    if ((response.status === 403 || response.status === 429) && remaining === "0") {
      throw new GitHubError("GitHub's hourly request limit is used up.", {
        status: response.status, resetAt: reset ? new Date(reset * 1000) : null, kind: "rate",
      });
    }
    if (response.status === 401) {
      throw new GitHubError("GitHub did not accept the token. Check it or remove it.", { status: 401, kind: "auth" });
    }
    if (response.status === 404) throw new GitHubError("Not found on GitHub.", { status: 404, kind: "missing" });
    if (response.status === 422) {
      throw new GitHubError("GitHub could not search for that username. Check the spelling.", { status: 422, kind: "user" });
    }
    throw new GitHubError(`GitHub answered ${response.status}.`, { status: response.status });
  }

  #trackRate(response) {
    const resource = response.headers.get("x-ratelimit-resource");
    const remaining = response.headers.get("x-ratelimit-remaining");
    const limit = response.headers.get("x-ratelimit-limit");
    const reset = response.headers.get("x-ratelimit-reset");
    if (!resource || remaining == null) return;
    this.rate[resource === "search" ? "search" : "core"] = {
      remaining: Number(remaining), limit: Number(limit), resetAt: reset ? new Date(Number(reset) * 1000) : null,
    };
  }

  async search(query, max = 200) {
    const items = [];
    for (let page = 1; items.length < max; page++) {
      const q = encodeURIComponent(query);
      const data = await this.get(`/search/issues?q=${q}&per_page=100&page=${page}&sort=updated&order=desc`);
      items.push(...(data.items || []));
      if ((data.items || []).length < 100 || items.length >= (data.total_count || 0)) break;
    }
    return items.slice(0, max);
  }

  async user(login) {
    return this.get(`/users/${encodeURIComponent(login)}`);
  }

  async timeline(repo, number) {
    // Oldest first, 100 at a time, so a long thread's newest comments are on a later page.
    const all = [];
    for (let page = 1; page <= 5; page++) {
      const events = await this.get(`/repos/${repo}/issues/${number}/timeline?per_page=100${page > 1 ? `&page=${page}` : ""}`);
      all.push(...events);
      if (events.length < 100) break;
    }
    return all;
  }
}

/** Run async jobs with a small concurrency limit, reporting progress. */
export async function pool(jobs, limit, onDone) {
  const results = new Array(jobs.length);
  let next = 0;
  let done = 0;
  let stopped = null;
  async function worker() {
    while (next < jobs.length) {
      const i = next++;
      if (stopped) {
        results[i] = { ok: false, error: stopped };
        continue;
      }
      try {
        results[i] = { ok: true, value: await jobs[i]() };
      } catch (error) {
        results[i] = { ok: false, error };
        // Once the request limit is used up, every further call would fail too.
        if (error && error.kind === "rate") stopped = error;
      }
      onDone && onDone(++done, jobs.length);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return results;
}
