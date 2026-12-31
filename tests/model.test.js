import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { assignedAt, classifyIssue, classifyPr, closingRefs, lastActivityBy, mentionedRefs, nextDeadline, sortItems, summarize } from "../src/model.js";
import { rulesFromTimeline } from "../src/rules.js";

const H = 3600_000;
const D = 24 * H;
const ME = "me";
const window = { start: new Date("2027-01-01T00:00:00Z"), end: new Date("2027-03-30T23:59:59Z"), label: "Winter of Code" };
const BEFORE = new Date("2026-12-29T12:00:00Z");
const DURING = new Date("2027-01-10T12:00:00Z");

function pr(over = {}) {
  return {
    number: 1, title: "A change", html_url: "https://github.com/o/r/pull/1",
    repository_url: "https://api.github.com/repos/o/r", state: "open", draft: false, body: "",
    created_at: "2026-12-20T10:00:00Z", updated_at: "2026-12-28T10:00:00Z",
    pull_request: { merged_at: null }, labels: [], ...over,
  };
}
function issue(over = {}) {
  return {
    number: 10, title: "A bug", html_url: "https://github.com/o/r/issues/10",
    repository_url: "https://api.github.com/repos/o/r", state: "open", created_at: "2026-12-20T10:00:00Z",
    updated_at: "2026-12-28T10:00:00Z", labels: [], ...over,
  };
}
const updateRule = (h) => [{ kind: "update", ms: h * H, quote: "Update every so often.", author: "owner" }];
const claimRule = (h) => [{ kind: "claim", ms: h * H, quote: "Open a PR within a while.", author: "bot" }];

test("merges count only inside the window, edges included", () => {
  const at = (iso) => classifyPr(pr({ state: "closed", pull_request: { merged_at: iso } }), { user: ME, now: DURING, window });
  assert.equal(at("2027-01-01T00:00:00Z").counts, true);
  assert.equal(at("2027-03-30T23:59:59Z").counts, true);
  const early = at("2026-12-31T23:59:00Z");
  assert.equal(early.counts, false);
  assert.match(early.headline, /before Winter of Code: does not count/);
  assert.match(at("2027-03-31T00:00:01Z").headline, /after Winter of Code/);
});

test("without a window a merge is simply done", () => {
  const item = classifyPr(pr({ state: "closed", pull_request: { merged_at: "2026-11-02T00:00:00Z" } }), { user: ME, now: DURING, window: null });
  assert.equal(item.status, "done");
  assert.equal(item.counts, null);
});

test("drafts wait for the window, then become your move", () => {
  const before = classifyPr(pr({ draft: true }), { user: ME, now: BEFORE, window });
  assert.equal(before.status, "waiting");
  assert.equal(+before.due, +window.start);
  assert.equal(classifyPr(pr({ draft: true }), { user: ME, now: DURING, window }).status, "todo");
});

test("a ready PR before the window warns that an early merge won't count", () => {
  const item = classifyPr(pr(), { user: ME, now: BEFORE, window });
  assert.match(item.notes[0], /would not count for Winter of Code/);
});

test("update deadline runs from the contributor's own last push or comment", () => {
  const timeline = [
    { event: "commented", user: { login: "owner" }, created_at: "2026-12-28T00:00:00Z" },
    { event: "commented", user: { login: "me" }, created_at: "2026-12-27T12:00:00Z" },
    { event: "committed", committer: { date: "2026-12-26T00:00:00Z" } },
  ];
  const detail = { timeline, linked: [], rules: updateRule(48) };
  const ok = classifyPr(pr(), { user: ME, now: new Date("2026-12-28T12:00:00Z"), window: null, detail });
  assert.equal(ok.status, "soon");
  assert.equal(ok.headline, "Post an update within 1 d");
  assert.equal(ok.due.toISOString(), "2026-12-29T12:00:00.000Z");
  const late = classifyPr(pr(), { user: ME, now: new Date("2026-12-29T15:00:00Z"), window: null, detail });
  assert.equal(late.status, "overdue");
  assert.match(late.headline, /^Update overdue by 3 h/);
});

test("a real thread: the update clock starts at the last comment on the PR or its issue", () => {
  const t233 = JSON.parse(fs.readFileSync(new URL("./fixtures/murmury-233.json", import.meta.url)));
  const t224 = JSON.parse(fs.readFileSync(new URL("./fixtures/murmury-224.json", import.meta.url)));
  const user = "SoumyadeepRoyKarmakar";
  const rules = [...rulesFromTimeline(t233, user, "233"), ...rulesFromTimeline(t224, user, "224")];
  const item = classifyPr(
    pr({ number: 233, body: "Closes #224", created_at: "2026-12-22T10:00:00Z", repository_url: "https://api.github.com/repos/GianlucaBave/murmury" }),
    { user, now: new Date("2027-01-01T12:00:00Z"), window: null, detail: { timeline: t233, linked: [{ ref: "224", timeline: t224 }], rules } },
  );
  const last = lastActivityBy(user, t233, null);
  assert.equal(+item.lastActivity, +last);
  assert.equal(+item.due, +last + 48 * H);
  assert.equal(item.status, "waiting");
});

test("claimed issue: covered by a PR that closes it, otherwise a countdown from assignment", () => {
  const prs = [pr({ number: 5, body: "Fixes #10" })];
  assert.equal(classifyIssue(issue(), { user: ME, now: DURING, prs }).status, "done");

  const timeline = [{ event: "assigned", assignee: { login: "me" }, created_at: "2027-01-08T12:00:00Z" }];
  const item = classifyIssue(issue(), { user: ME, now: DURING, prs: [], detail: { timeline, rules: claimRule(6 * 24) } });
  assert.equal(item.status, "todo");
  assert.equal(item.headline, "Open a pull request within 4 d");
  assert.equal(item.due.toISOString(), "2027-01-14T12:00:00.000Z");

  const late = classifyIssue(issue(), { user: ME, now: new Date("2027-01-15T12:00:00Z"), prs: [], detail: { timeline, rules: claimRule(6 * 24) } });
  assert.equal(late.status, "overdue");
});

test("an issue mentioned without a closing word gets a note, not a link", () => {
  const item = classifyIssue(issue(), { user: ME, now: DURING, prs: [pr({ number: 7, body: "Related to #10" })] });
  assert.equal(item.status, "todo");
  assert.match(item.notes[0], /without "Closes #10"/);
});

test("links: closing words, cross-repo refs and plain mentions", () => {
  const p = pr({ body: "Closes #3, fixes other/repo#4. See #5 and https://x.io/a#6" });
  assert.deepEqual(closingRefs(p).sort(), ["o/r#3", "other/repo#4"]);
  assert.deepEqual(mentionedRefs(p), ["o/r#5"]);
});

test("assignedAt takes the latest assignment to the contributor only", () => {
  const t = [
    { event: "assigned", assignee: { login: "me" }, created_at: "2026-12-20T00:00:00Z" },
    { event: "assigned", assignee: { login: "ME" }, created_at: "2026-12-24T00:00:00Z" },
    { event: "assigned", assignee: { login: "other" }, created_at: "2026-12-26T00:00:00Z" },
  ];
  assert.equal(assignedAt("me", t).toISOString(), "2026-12-24T00:00:00.000Z");
});

test("sorting puts overdue first, then the nearest deadline, and summary counts", () => {
  const items = [
    classifyPr(pr({ number: 1, state: "closed", pull_request: { merged_at: "2027-01-05T00:00:00Z" } }), { user: ME, now: DURING, window }),
    classifyPr(pr({ number: 2, draft: true }), { user: ME, now: DURING, window }),
    classifyPr(pr({ number: 3 }), { user: ME, now: DURING, window, detail: { timeline: [], linked: [], rules: updateRule(24) } }),
    classifyIssue(issue(), { user: ME, now: DURING, prs: [] }),
  ];
  const sorted = sortItems(items);
  assert.deepEqual(sorted.map((i) => i.number), [3, 2, 10, 1]);
  assert.equal(nextDeadline(sorted, DURING).number, 3);
  const s = summarize(sorted, window);
  assert.equal(s.overdue, 1);
  assert.equal(s.counted, 1);
  assert.equal(s.yourMove, 3);
});
