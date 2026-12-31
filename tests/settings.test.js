import { test } from "node:test";
import assert from "node:assert/strict";
import { ignoreRepository, inQuietHours, makeBackup, normalizeSettings, planReminders, readBackup, reminderStage } from "../src/settings.js";

test("adding a repository to the skip setting normalizes and deduplicates it", () => {
  assert.deepEqual(ignoreRepository(["Other/Repo", "OWNER/REPO"], "owner/repo"), ["other/repo", "owner/repo"]);
  assert.deepEqual(ignoreRepository([], "  New/Project  "), ["new/project"]);
});

test("old settings gain the new options, and odd values fall back", () => {
  const s = normalizeSettings({ user: "octocat", notify: true, theme: "dark", ignore: ["a/b", "nonsense", 4], window: { on: true, label: "WoC", from: "2027-01-01", to: "2027-03-01" } });
  assert.deepEqual([s.user, s.theme, s.notify, s.leads, s.morning, s.map, s.calm], ["octocat", "dark", true, [24, 3], "09:00", null, false]);
  assert.deepEqual(s.ignore, ["a/b"]);
  assert.equal(s.window.goal, null);
  const odd = normalizeSettings({ user: "<b>", theme: "pink", leads: [5], map: 99, morning: "25:00", quiet: { on: true, from: "x" }, window: { goal: "-3", from: "soon" } });
  assert.deepEqual([odd.user, odd.theme, odd.leads, odd.map, odd.morning, odd.quiet.from, odd.window.goal, odd.window.from], ["", null, [24, 3], null, "09:00", "22:00", null, ""]);
  assert.equal(normalizeSettings(null).user, "");
});

test("a reminder is due at the shortest lead a deadline is inside of", () => {
  const h = 3600_000;
  assert.equal(reminderStage(30 * h, [24, 3]), null);
  assert.equal(reminderStage(20 * h, [24, 3]), 24);
  assert.equal(reminderStage(2 * h, [72, 24, 3]), 3);
  assert.equal(reminderStage(0.5 * h, [72]), 72);
  assert.equal(reminderStage(-1, [24]), null);
});

test("quiet hours can run past midnight", () => {
  const at = (hh, mm = 0) => new Date(2027, 0, 1, hh, mm);
  const night = { on: true, from: "22:00", to: "08:00" };
  assert.deepEqual([at(23), at(3), at(7, 59), at(8), at(12)].map((d) => inQuietHours(d, night)), [true, true, true, false, false]);
  assert.equal(inQuietHours(at(13), { on: true, from: "12:00", to: "14:00" }), true);
  assert.equal(inQuietHours(at(23), { ...night, on: false }), false);
});

test("a backup survives the round trip, never holds a token, and rejects other files", () => {
  const text = makeBackup({ user: "octocat", token: "secret", morning: "08:30" }, { "a/b#1": { note: "rebase", until: "2027-01-02T08:00:00.000Z" } }, 0);
  assert.ok(!text.includes("secret"));
  const back = readBackup(text);
  assert.equal(back.settings.morning, "08:30");
  assert.deepEqual(back.marks, { "a/b#1": { note: "rebase", until: "2027-01-02T08:00:00.000Z" } });
  assert.deepEqual(readBackup('{"app":"mergeday","version":1,"marks":{"x":{"until":"never","evil":1}}}').marks, {});
  for (const bad of ["", "[]", "null", '{"app":"other","version":1}']) assert.equal(readBackup(bad), null);
});

test("reminders are planned ahead, wait for quiet hours, and never pass the deadline", () => {
  const at = (d, hh) => +new Date(2027, 0, d, hh);
  const quiet = { on: true, from: "22:00", to: "08:00" };
  const plan = (due, leads, now, q = quiet) => planReminders([{ id: "a/b#1", due: new Date(due) }, { id: "c/d#2", due: null }], { leads, quiet: q }, now).map((r) => [r.at, r.lead]);
  assert.deepEqual(plan(at(5, 12), [72, 24, 3], at(3, 0)), [[at(4, 12), 24], [at(5, 9), 3]]);
  assert.deepEqual(plan(at(5, 9), [3, 1], at(4, 0)), [[at(5, 8), 1]]);
  assert.deepEqual(plan(at(5, 7), [3], at(4, 0)), []);
  assert.deepEqual(plan(at(5, 7), [3], at(4, 0), { on: false }), [[at(5, 4), 3]]);
});
