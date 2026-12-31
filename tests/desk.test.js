import { test } from "node:test";
import assert from "node:assert/strict";
import { action, brief, changesSince, draftComment, isSnoozed, morningIn, reviveReport, snapshot, statusNow } from "../src/desk.js";
import { asksForSomething, threadEvents, unanswered } from "../src/thread.js";
import { classifyPr } from "../src/model.js";
import { mergedMarkdown } from "../src/export.js";
import { migrateStorage } from "../src/settings.js";
import { GitHub } from "../src/github.js";
import { sampleBaseline, sampleReport } from "../app/sample.js";

const H = 3600_000;
const NOW = new Date(2027, 0, 5, 12, 0);
const at = (h) => new Date(+NOW + h * H).toISOString();
const person = (login, h, body, extra = {}) => ({ event: "commented", user: { login }, author_association: "MEMBER", created_at: at(h), body, ...extra });
const push = (h) => ({ event: "committed", committer: { date: at(h) } });
const raw = {
  number: 1, title: "A change", html_url: "https://github.com/o/r/pull/1", repository_url: "https://api.github.com/repos/o/r",
  state: "open", draft: false, body: "", created_at: at(-100), updated_at: at(-1), pull_request: { merged_at: null }, labels: [],
};
const classify = (timeline, rules = []) => classifyPr(raw, { user: "me", now: NOW, window: null, detail: { timeline, linked: [], rules } });

test("a request for changes is your move until you push again", () => {
  const review = { event: "reviewed", state: "changes_requested", user: { login: "mk" }, author_association: "OWNER", submitted_at: at(-5), body: "Handle nulls." };
  const item = classify([push(-10), review]);
  assert.equal(item.status, "todo");
  assert.equal(item.ask, "mk asked for changes");
  assert.equal(classify([push(-10), review, push(-2)]).status, "waiting");
});

test("a question is your move, a remark or a stranger's question is not", () => {
  assert.equal(classify([push(-10), person("mk", -5, "Could you add a test?")]).status, "todo");
  assert.equal(classify([push(-10), person("mk", -5, "Thanks, I'll look tomorrow.")]).status, "waiting");
  assert.equal(classify([push(-10), person("x", -5, "Any news?", { author_association: "NONE" })]).status, "waiting");
  assert.equal(classify([push(-10), person("ci[bot]", -5, "Please sign the CLA?")]).status, "waiting");
  assert.match(classify([push(-10), { event: "reviewed", state: "approved", user: { login: "mk" }, author_association: "OWNER", submitted_at: at(-5) }]).headline, /^Approved by mk/);
});

test("quoted lines and links don't count as a question", () => {
  assert.equal(asksForSomething("> could you check?\nDone, merged soon."), false);
  assert.equal(asksForSomething("See https://x.io/?a=1"), false);
});

test("events are sorted and unanswered ones come newest first", () => {
  const events = threadEvents("Me", [person("a", -2, "two"), person("a", -3, "one"), push(-4), person("me", -9, "hi")]);
  assert.deepEqual(events.map((e) => e.kind), ["comment", "push", "reply", "reply"]);
  assert.deepEqual(unanswered(events).map((e) => e.text), ["two", "one"]);
});

test("a deadline that nears while the list is open changes status", () => {
  const item = { status: "waiting", due: new Date(+NOW + 20 * H), dueWhat: "Post an update", headline: "Waiting for review" };
  assert.equal(statusNow(item, NOW), "soon");
  assert.equal(statusNow(item, new Date(+NOW + 21 * H)), "overdue");
  assert.equal(statusNow({ ...item, dueWhat: "Mark ready for review" }, NOW), "waiting");
  assert.equal(action({ ...item, status: "soon", ask: "mk asked for changes" }), "Post an update. mk asked for changes");
});

test("snoozed items return on time, when urgent, or when someone answers", () => {
  const mark = { until: at(24), since: at(-1) };
  const item = { status: "todo", reply: { at: at(-3) } };
  assert.equal(isSnoozed(item, mark, NOW), true);
  assert.equal(isSnoozed(item, mark, new Date(+NOW + 25 * H)), false);
  assert.equal(isSnoozed({ ...item, status: "soon" }, mark, NOW), false);
  assert.equal(isSnoozed({ ...item, reply: { at: at(1) } }, mark, NOW), false);
  assert.equal(morningIn(1, NOW).getHours(), 9);
  assert.equal(morningIn(1, NOW).getDate(), 6);
});

test("changes since a snapshot: merges, answers and new claims, once", () => {
  const base = { id: "o/r#1", repo: "o/r", number: 1, kind: "pr", state: "open", status: "waiting", reply: null };
  const before = snapshot([base], at(-24));
  assert.deepEqual(changesSince(before, [base]), []);
  const now = [
    { ...base, state: "merged", mergedAt: new Date(+NOW - 2 * H) },
    { ...base, id: "o/r#2", number: 2, state: "merged", mergedAt: new Date(+NOW - 90 * H) },
    { ...base, id: "o/r#3", number: 3, kind: "issue", state: "claimed" },
    { ...base, id: "o/r#4", number: 4, reply: { at: at(-1), who: "mk", kind: "approved" } },
  ];
  assert.deepEqual(changesSince(before, now).map((c) => c.text), ["r #1 was merged", "r #3 was assigned to you", "mk approved r #4"]);
  assert.deepEqual(changesSince(snapshot(now, NOW), now), []);
});

test("the brief leads with the most pressing thing", () => {
  const item = (status, h, extra = {}) => ({ repo: "o/r", number: 1, status, due: h == null ? null : new Date(+NOW + h * H), dueWhat: "Post an update", ...extra });
  assert.equal(brief([item("soon", 3), item("todo"), item("waiting")], NOW).lead, "Post an update on r #1 by 15:00 today.");
  assert.equal(brief([item("soon", 3), item("todo"), item("waiting")], NOW).rest, "One more is your move, one is waiting on maintainers.");
  assert.equal(brief([item("soon", 20)], NOW).lead, "Post an update on r #1 by 08:00 tomorrow.");
  assert.equal(brief([item("overdue", -5)], NOW).lead, "Post an update on r #1. It's 5 h late.");
  assert.equal(brief([item("todo")], NOW).lead, "Nothing is due today.");
  assert.equal(brief([], NOW).lead, "You have nothing open.");
});

test("drafts state the next date only when the project set a rhythm", () => {
  assert.match(draftComment("progress", { rules: [{ kind: "update", ms: 48 * H }] }, NOW), /post again by 7 Jan/);
  assert.doesNotMatch(draftComment("progress", { rules: [] }, NOW), /post again/);
});

test("a stored report comes back with dates and the same brief", async () => {
  const report = await sampleReport(NOW);
  const back = reviveReport(JSON.parse(JSON.stringify(report)));
  assert.deepEqual(back.items, report.items);
  assert.equal(+back.window.end, +report.window.end);
});

test("the sample shows every kind of status", async () => {
  const report = await sampleReport(NOW);
  const status = Object.fromEntries(report.items.map((i) => [i.id, i.status]));
  assert.equal(status["tidepool-dev/harbor#412"], "soon");
  assert.equal(status["quietloop/lantern#77"], "todo");
  assert.equal(status["mapwright/tiles#58"], "waiting");
  assert.equal(changesSince(sampleBaseline(NOW), report.items).length, 2);
  assert.match(mergedMarkdown(report.items), /\*\*tidepool-dev\/harbor\*\*\n- \[Stream large/);
});

test("Holdfast settings and token move over, cached answers go", () => {
  const map = new Map([["holdfast:settings", "{\"user\":\"a\"}"], ["holdfast:token", "t"], ["holdfast:etag:x", "1"], ["holdfast:etag:index", "[]"], ["mergeday:token", "newer"], ["other", "keep"]]);
  const storage = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k), key: (i) => [...map.keys()][i], get length() { return map.size; } };
  migrateStorage(storage);
  assert.deepEqual([...map], [["mergeday:token", "newer"], ["other", "keep"], ["mergeday:settings", "{\"user\":\"a\"}"]]);
});

test("long threads are read to the last page", async () => {
  const pages = [];
  const fetchImpl = async (url) => {
    pages.push(url);
    const body = Array.from({ length: pages.length === 1 ? 100 : 3 }, (_, i) => i);
    return { ok: true, status: 200, headers: new Headers({}), json: async () => body };
  };
  assert.equal((await new GitHub({ fetchImpl }).timeline("o/r", 1)).length, 103);
  assert.equal(pages.length, 2);
});
