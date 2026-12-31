import { test } from "node:test";
import assert from "node:assert/strict";
import { collect } from "../src/collect.js";
import { GitHub, memoryCache } from "../src/github.js";
import { toICS, toMarkdown } from "../src/export.js";

function item(number, repo, extra = {}) {
  return {
    number, title: `Item ${number}`, html_url: `https://github.com/${repo}/pull/${number}`,
    repository_url: `https://api.github.com/repos/${repo}`, state: "open", draft: false, body: "",
    created_at: "2027-01-02T10:00:00Z", updated_at: "2027-01-04T10:00:00Z", labels: [], ...extra,
  };
}

const PRS_OPEN = [item(1, "a/fast", { body: "Closes #7", pull_request: { merged_at: null } })];
const PRS_CLOSED = [item(3, "a/fast", { state: "closed", pull_request: { merged_at: "2027-01-03T00:00:00Z" } })];
const ISSUES = [item(7, "a/fast"), item(9, "a/slow")];
const TIMELINES = {
  "a/fast#1": [{ event: "commented", user: { login: "me" }, created_at: "2027-01-04T00:00:00Z" }],
  "a/fast#7": [
    { event: "assigned", assignee: { login: "me" }, created_at: "2027-01-01T00:00:00Z" },
    { event: "commented", user: { login: "keeper" }, author_association: "OWNER", created_at: "2027-01-01T01:00:00Z",
      body: "Assigned! Please post an update at least every 2 days.", html_url: "https://github.com/a/fast/issues/7#c1" },
  ],
  "a/slow#9": [
    { event: "assigned", assignee: { login: "me" }, created_at: "2027-01-03T00:00:00Z" },
    { event: "commented", user: { login: "bot[bot]", type: "Bot" }, created_at: "2027-01-03T00:00:01Z",
      body: "You will have 6 days to complete it!", html_url: "https://github.com/a/slow/issues/9#c2" },
  ],
};

function fakeFetch(log, { limitAfter = Infinity } = {}) {
  let calls = 0;
  return async (url, { headers }) => {
    log.push({ url, headers });
    const u = new URL(url);
    const ok = (body, extra = {}) => ({
      ok: true, status: 200, json: async () => body,
      headers: new Headers({ etag: `"${u.pathname}"`, "x-ratelimit-resource": u.pathname.startsWith("/search") ? "search" : "core", "x-ratelimit-remaining": "50", "x-ratelimit-limit": "60", ...extra }),
    });
    if (headers["If-None-Match"]) return { ok: false, status: 304, headers: new Headers({}), json: async () => ({}) };
    if (u.pathname === "/search/issues") {
      const q = u.searchParams.get("q");
      const items = q.includes("assignee") ? ISSUES : q.includes("is:open") ? PRS_OPEN : PRS_CLOSED;
      return ok({ total_count: items.length, items });
    }
    if (++calls > limitAfter) {
      return { ok: false, status: 403, json: async () => ({}), headers: new Headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1798800000" }) };
    }
    const m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/timeline$/);
    return ok(TIMELINES[`${m[1]}#${m[2]}`] || []);
  };
}

const NOW = "2027-01-05T12:00:00Z";

test("collects PRs and claims, reads each thread once and applies their rules", async () => {
  const log = [];
  const report = await collect(new GitHub({ fetchImpl: fakeFetch(log) }), { user: "me", now: NOW });
  const byId = Object.fromEntries(report.items.map((i) => [i.id, i]));

  assert.equal(byId["a/fast#1"].due.toISOString(), "2027-01-06T00:00:00.000Z"); // last comment + 2 days, rule from #7
  assert.equal(byId["a/fast#1"].status, "soon");
  assert.equal(byId["a/fast#7"].status, "done");
  assert.equal(byId["a/slow#9"].headline, "Open a pull request within 3 d");
  assert.equal(byId["a/slow#9"].rules[0].author, "bot[bot]");
  assert.equal(report.next.id, "a/fast#1");
  const timelineCalls = log.filter((l) => l.url.includes("/timeline"));
  assert.equal(timelineCalls.length, 3);
});

test("a second run sends ETags and reuses cached answers", async () => {
  const log = [];
  const cache = memoryCache();
  await collect(new GitHub({ fetchImpl: fakeFetch(log), cache }), { user: "me", now: NOW });
  const second = [];
  const report = await collect(new GitHub({ fetchImpl: fakeFetch(second), cache }), { user: "me", now: NOW });
  assert.ok(second.every((l) => l.headers["If-None-Match"]));
  assert.equal(report.items.length, 4);
});

test("when the request limit runs out, it keeps what it has and says what's missing", async () => {
  const report = await collect(new GitHub({ fetchImpl: fakeFetch([], { limitAfter: 1 }) }), { user: "me", now: NOW });
  assert.equal(report.items.length, 4);
  assert.match(report.warnings[0], /request limit ran out, so 2 threads could not be read/);
});

test("ignored repositories are left out", async () => {
  const report = await collect(new GitHub({ fetchImpl: fakeFetch([]) }), { user: "me", now: NOW, ignore: ["A/SLOW"] });
  assert.ok(report.items.every((i) => i.repo !== "a/slow"));
});

test("exports a calendar with a reminder per deadline and a Markdown status", async () => {
  const report = await collect(new GitHub({ fetchImpl: fakeFetch([]) }), { user: "me", now: NOW });
  const ics = toICS(report);
  assert.match(ics, /BEGIN:VCALENDAR\r\n/);
  assert.equal(ics.match(/BEGIN:VEVENT/g).length, 2);
  assert.match(ics, /TRIGGER:-PT6H/);
  assert.ok(ics.split("\r\n").every((line) => new TextEncoder().encode(line).length <= 75));
  const md = toMarkdown(report);
  assert.match(md, /^\*\*Contribution status for @me\*\*/);
  assert.match(md, /\[a\/slow#9\]\(https:\/\/github\.com\/a\/slow\/pull\/9\)/);
});

test("calls fetch as a plain function, the way browsers require", async () => {
  const strict = function (url, init) {
    if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation");
    return fakeFetch([])(url, init);
  };
  const report = await collect(new GitHub({ fetchImpl: strict }), { user: "me", now: NOW });
  assert.equal(report.items.length, 4);
});
