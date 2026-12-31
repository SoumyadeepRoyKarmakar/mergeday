import { collect } from "../src/collect.js";
import { GitHub, GitHubError, storageCache } from "../src/github.js";
import { nextDeadline, sortItems, summarize } from "../src/model.js";
import { mergedMarkdown, toICS, toMarkdown } from "../src/export.js";
import { ignoreRepository, migrateStorage } from "../src/settings.js";
import { DAY, HOUR, dayEnd, dayStart, isoDay, shortDateTime, span } from "../src/time.js";
import { LIVE, brief, changesSince, draftComment, draftKinds, isSnoozed, morningIn, reviveReport, shortRef, snapshot, statusNow } from "../src/desk.js";
import { sampleBaseline, sampleReport } from "./sample.js";
import { $, EASE, ago, assignLines, bullet, copy, download, esc, motion, toast } from "./ui.js";
import { drawLines, linesSkeleton, updateCountdown } from "./lines.js";
import { changesHTML, groupsOf, listHTML, listSkeleton, mergedHTML, panelHTML, warningsHTML } from "./views.js";

const USER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const KEY = { settings: "mergeday:settings", token: "mergeday:token", report: "mergeday:report", marks: "mergeday:marks", seen: "mergeday:seen", told: "mergeday:told" };
const REFRESH_EVERY = 10 * 60_000;
const wide = matchMedia("(min-width: 940px)");

/* ---------- Storage and settings ---------- */

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

function loadSettings() {
  const s = { user: "", window: { on: false, label: "", from: "", to: "" }, ignore: [], theme: null, notify: false, ...read(KEY.settings, {}) };
  const q = new URLSearchParams(location.search);
  if (q.get("u") && USER_RE.test(q.get("u"))) s.user = q.get("u");
  if (q.get("from") && q.get("to")) s.window = { on: true, label: q.get("label") || "", from: q.get("from"), to: q.get("to") };
  s.sample = q.get("sample") === "1";
  return s;
}
function saveSettings() {
  const { sample, ...rest } = settings;
  write(KEY.settings, rest);
}
const getToken = () => localStorage.getItem(KEY.token) || sessionStorage.getItem(KEY.token) || "";
function setToken(token, remember) {
  localStorage.removeItem(KEY.token);
  sessionStorage.removeItem(KEY.token);
  if (token) (remember ? localStorage : sessionStorage).setItem(KEY.token, token);
}
function activeWindow() {
  const w = settings.window;
  if (!w || !w.on || !w.from || !w.to) return null;
  const start = dayStart(w.from);
  const end = dayEnd(w.to);
  if (!start || !end || end < start) return null;
  return { start, end, label: w.label.trim() || "your event" };
}

migrateStorage(localStorage);
migrateStorage(sessionStorage);

let settings = loadSettings();
let report = null;
let view = "today";
let selected = null;
let filter = null;
let composing = null;
let loading = false;
let epoch = 0;
let stale = false;
let refreshTimer = null;
let marks = {};
let seen = null;
let previous = new Map();
let mapDrawn = false;
const drafts = new Map();
const closedGroups = new Set(["snoozed", "covered"]);

function saveMarks() {
  if (!settings.sample && !write(KEY.marks, marks)) toast("This browser is out of space, so that wasn't saved.");
}
function mark(id, change) {
  const next = { ...marks[id], ...change };
  for (const k of Object.keys(next)) if (!next[k]) delete next[k];
  if (Object.keys(next).length) marks[id] = next; else delete marks[id];
  saveMarks();
}

/* ---------- Page state ---------- */

function applyTheme() {
  const dark = settings.theme ? settings.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  $("themeButton").setAttribute("aria-label", dark ? "Switch to light" : "Switch to dark");
}

function show(section) {
  for (const id of ["start", "today", "merged", "failure"]) $(id).hidden = id !== section;
  const inside = section === "today" || section === "merged";
  $("tabs").hidden = $("jumpButton").hidden = !inside;
  $("refreshButton").hidden = $("whoButton").hidden = section === "start";
  $("foot").hidden = !inside || !report;
  for (const b of $("tabs").children) b.toggleAttribute("aria-current", b.dataset.view === section);
  for (const b of $("tabs").querySelectorAll("[aria-current]")) b.setAttribute("aria-current", "page");
}

function go(to) {
  view = to;
  closePanel();
  show(view);
  if (view === "today") draw();
  scrollTo(0, 0);
}

function progress(fraction) {
  const bar = $("progress");
  bar.classList.toggle("on", fraction !== null);
  bar.firstElementChild.style.width = `${Math.round((fraction ?? 1) * 100)}%`;
}

function setWho(login, avatar) {
  $("whoName").textContent = `@${login}`;
  const img = $("avatar");
  img.hidden = !avatar;
  if (avatar) img.src = `${avatar}${avatar.includes("?") ? "&" : "?"}s=52`;
  $("whoButton").classList.toggle("bare", !avatar);
}

/* ---------- Loading ---------- */

function skeleton() {
  $("brief").innerHTML = `<h1 class="shimmer-text">Reading your threads</h1><p id="loadingText">${settings.sample ? "Building the sample." : `Finding open work for @${esc(settings.user)}.`}</p>`;
  $("changes").hidden = true;
  $("warnings").innerHTML = "";
  $("lines").hidden = false;
  $("lines").innerHTML = linesSkeleton();
  $("list").innerHTML = listSkeleton();
  $("panel").innerHTML = "";
}

/** Show the last list at once, then bring it up to date. */
function open() {
  epoch++;
  report = null;
  selected = filter = composing = null;
  mapDrawn = false;
  previous = new Map();
  drafts.clear();
  marks = settings.sample ? {} : read(KEY.marks, {});
  seen = null;
  if (settings.sample) seen = sampleBaseline(new Date());
  else {
    const kept = read(KEY.report, null);
    const last = read(KEY.seen, null);
    if (last && last.user === settings.user.toLowerCase()) seen = last;
    if (kept && kept.user && kept.user.toLowerCase() === settings.user.toLowerCase()) {
      try {
        report = reviveReport(kept);
        stale = true;
        setWho(report.user, report.avatar);
        show(view);
        render();
      } catch { report = null; }
    }
  }
  load();
}

async function load() {
  if (loading) return;
  loading = true;
  $("refreshButton").classList.add("spinning");
  $("lines").classList.add("reading");
  if (!report) {
    view = "today";
    document.title = "Mergeday";
    setWho(settings.sample ? "you" : settings.user, null);
    show("today");
    skeleton();
  }
  progress(0.05);
  const asked = epoch;
  try {
    let fresh;
    if (settings.sample) {
      fresh = await sampleReport(new Date());
      setWho("you", null);
    } else {
      const github = new GitHub({ token: getToken(), cache: storageCache(localStorage) });
      // The profile only adds the avatar and exact spelling. If it can't be read
      // for any reason other than "no such user", carry on without it.
      const profile = await github.user(settings.user).catch((error) => {
        if (error.kind === "missing") throw new GitHubError(`There's no GitHub user called @${settings.user}.`, { kind: "user" });
        if (["rate", "auth", "network"].includes(error.kind)) throw error;
        return { login: settings.user, avatar_url: null };
      });
      setWho(profile.login, profile.avatar_url);
      fresh = await collect(github, {
        user: profile.login,
        window: activeWindow(),
        ignore: settings.ignore,
        onProgress: ({ phase, done, total }) => {
          progress(phase === "search" ? 0.12 : 0.15 + 0.85 * (total ? done / total : 1));
          const text = $("loadingText");
          if (text && phase === "threads") text.textContent = `${done} of ${total} threads read.`;
        },
      });
      fresh.avatar = profile.avatar_url;
    }
    // The account or settings changed while this was loading: its answer is no longer wanted.
    if (asked !== epoch) return;
    report = fresh;
    stale = false;
    if (!settings.sample) {
      if (!write(KEY.report, report)) localStorage.removeItem(KEY.report);
      if (!seen) markSeen();
    }
    show(view);
    render();
  } catch (error) {
    if (asked !== epoch) return;
    // A list from earlier beats an error page.
    if (report && error && ["network", "rate"].includes(error.kind)) {
      render();
      $("warnings").innerHTML = warningsHTML([`${error.message} Showing the list from ${ago(report.now)}.${error.kind === "rate" ? " A token raises the limit." : ""}`]);
    } else fail(error);
  } finally {
    loading = false;
    progress(null);
    $("refreshButton").classList.remove("spinning");
    $("lines").classList.remove("reading");
    scheduleRefresh();
    if (asked !== epoch && (settings.sample || settings.user)) load();
  }
}

function fail(error) {
  if (!error || !error.kind) console.error(error);
  const kind = error && error.kind;
  $("failureTitle").textContent = {
    rate: "GitHub's hourly limit is used up",
    user: "That username didn't work",
    auth: "The token was refused",
    network: "Couldn't reach GitHub",
  }[kind] || "Couldn't load your work";
  let text = kind ? error.message : "Something went wrong while reading from GitHub.";
  if (kind === "rate") {
    text += error.resetAt ? ` It resets at ${error.resetAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "";
    text += " Add a read-only token in settings to get 5,000 requests an hour.";
  }
  $("failureText").textContent = text;
  closePanel();
  report = null;
  document.title = "Mergeday";
  show("failure");
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  if (settings.sample || !settings.user) return;
  refreshTimer = setTimeout(() => (document.visibilityState === "visible" ? load() : scheduleRefresh()), REFRESH_EVERY);
}

/* ---------- Rendering ---------- */

const itemOf = (id) => report && report.items.find((i) => i.id === id);
const awake = () => report.items.filter((i) => !isSnoozed(i, marks[i.id], Date.now()));
const visibleRows = () => [...$("list").querySelectorAll("ul:not([hidden]) .row")];

function render() {
  if (!report) return;
  const now = Date.now();
  for (const item of report.items) item.status = statusNow(item, now);
  report.items = sortItems(report.items);
  report.summary = summarize(report.items, report.window);
  report.next = nextDeadline(awake(), now);
  assignLines(report.items.map((i) => i.repo));
  if (filter && !report.items.some((i) => i.repo === filter)) filter = null;

  for (const el of document.querySelectorAll("[data-sample]")) el.hidden = !settings.sample;
  renderBrief(now);
  $("changes").hidden = true;
  const changes = changesSince(seen, report.items);
  if (changes.length) { $("changes").innerHTML = changesHTML(changes, seen); $("changes").hidden = false; }
  $("warnings").innerHTML = warningsHTML(report.warnings);

  const groups = groupsOf(report.items, marks, filter, now);
  const ids = groups.flatMap((g) => g.items.map((i) => i.id));
  if (!ids.includes(selected)) { selected = ids[0] || null; composing = null; }
  renderList(groups);
  renderPanel();
  draw();
  $("merged").innerHTML = mergedHTML(report);
  // Positions are set here, not in markup, so the page's strict style policy holds.
  for (const el of $("merged").querySelectorAll("[data-x]")) el.style.left = `${el.dataset.x}%`;
  for (const el of $("merged").querySelectorAll("[data-w]")) el.style.width = `${el.dataset.w}%`;
  renderFoot();
  renderTitle();
}

function renderBrief(now) {
  const { lead, rest } = brief(awake(), now);
  const today = new Date(now).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  $("brief").innerHTML = `<h1>${esc(lead.replace(/ #/g, "\u00a0#"))}</h1><p>${esc(today)}. ${esc(rest)}</p>`;
}

function renderList(groups = groupsOf(report.items, marks, filter, Date.now())) {
  // Remember where every row sat, so changes can glide instead of jump.
  const before = new Map(visibleRows().map((el) => [el.dataset.select, el.getBoundingClientRect().top]));
  const focused = $("list").contains(document.activeElement) ? document.activeElement : null;
  const back = focused && ["select", "filter", "group"].filter((k) => focused.dataset[k]).map((k) => `[data-${k}="${CSS.escape(focused.dataset[k])}"]`)[0];
  const repos = [...new Set(report.items.filter((i) => LIVE.includes(i.status)).map((i) => i.repo))].sort((a, b) => a.split("/")[1].localeCompare(b.split("/")[1]));
  $("list").innerHTML = listHTML(groups, { marks, selected, filter, repos, closed: closedGroups, user: report.user });
  if (back) $("list").querySelector(back)?.focus({ preventScroll: true });
  for (const el of visibleRows()) {
    const old = before.get(el.dataset.select);
    const dy = old == null ? 0 : old - el.getBoundingClientRect().top;
    if (motion() && Math.abs(dy) > 2) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: EASE });
    const was = previous.get(el.dataset.select);
    if (was && was !== el.dataset.status) el.classList.add("flash");
  }
  previous = new Map(report.items.map((i) => [i.id, i.status]));
}

function draftText(item) {
  const key = `${item.id} ${composing}`;
  return drafts.get(key) ?? draftComment(composing, item, Date.now());
}

function renderPanel(force = false) {
  const panel = $("panel");
  const item = itemOf(selected);
  if (!item) { panel.innerHTML = ""; panel.hidden = true; closePanel(); return; }
  // Never pull a text box away from someone who is typing in it.
  if (!force && panel.dataset.id === item.id && panel.contains(document.activeElement) && document.activeElement.matches("textarea")) return;
  panel.hidden = false;
  panel.dataset.id = item.id;
  const live = LIVE.includes(item.status);
  if (!live) composing = null;
  panel.innerHTML = panelHTML(item, marks[item.id], { composing, draft: composing ? draftText(item) : "", snoozed: isSnoozed(item, marks[item.id], Date.now()) });
}

function draw() {
  if (!report || view !== "today") return;
  const items = filter ? awake().filter((i) => i.repo === filter) : awake();
  drawLines($("lines"), items, { selected: wide.matches || document.body.classList.contains("sheet") ? selected : null, animate: !mapDrawn && motion() });
  mapDrawn = true;
}

function renderFoot() {
  $("foot").hidden = false;
  if (settings.sample) { $("footText").textContent = "Sample data with made-up projects. Nothing was read from GitHub."; return; }
  const core = !stale && report.rate && report.rate.core;
  $("footText").textContent = `Read from GitHub at ${ago(report.now)}.${core ? ` ${core.remaining} of ${core.limit} requests left this hour.` : ""} Refreshes every 10 minutes while open. Your notes stay in this browser.`;
}

function renderTitle() {
  const next = report.next;
  const left = next && next.due - Date.now();
  document.title = next && left < 3 * DAY ? `${left <= 0 ? `${span(-left)} late` : span(left)}: ${shortRef(next)} | Mergeday` : "Mergeday";
  if (navigator.setAppBadge && !settings.sample) {
    const n = awake().filter((i) => ["overdue", "soon", "todo"].includes(i.status)).length;
    (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  }
}

/* ---------- Selecting ---------- */

function select(id, { sheet = true, scroll = false } = {}) {
  if (!itemOf(id)) return;
  if (id !== selected) composing = null;
  selected = id;
  for (const el of $("list").querySelectorAll(".row")) el.toggleAttribute("aria-current", el.dataset.select === id);
  for (const el of $("list").querySelectorAll(".row[aria-current]")) {
    el.setAttribute("aria-current", "true");
    if (scroll) el.scrollIntoView({ block: "nearest" });
  }
  renderPanel(true);
  $("panel").scrollTop = 0;
  if (!wide.matches && sheet) openPanel();
  draw();
}

function openPanel() {
  document.body.classList.add("sheet");
  for (const el of outsidePanel()) el.inert = true;
  $("panel").setAttribute("role", "dialog");
  $("panel").focus();
}
function closePanel() {
  if (!document.body.classList.contains("sheet")) return;
  document.body.classList.remove("sheet");
  for (const el of outsidePanel()) el.inert = false;
  $("panel").removeAttribute("role");
  $("list").querySelector(".row[aria-current]")?.focus({ preventScroll: true });
}
const outsidePanel = () => [document.querySelector(".bar"), $("foot"), $("list"), ...[...$("today").children].filter((el) => !el.matches(".desk"))];
wide.addEventListener("change", () => { closePanel(); draw(); });

/** Open an item from anywhere, even if its group is folded or filtered out. */
function reveal(id) {
  const item = itemOf(id);
  if (!item) return;
  if (["merged", "closed"].includes(item.state)) { go("merged"); return; }
  if (view !== "today") go("today");
  if (filter && item.repo !== filter) filter = null;
  const group = groupsOf(report.items, marks, null, Date.now()).find((g) => g.items.includes(item));
  if (group) closedGroups.delete(group.key);
  selected = id;
  renderList();
  select(id, { scroll: true });
}

function step(by) {
  const rows = visibleRows();
  if (!rows.length) return;
  const at = rows.findIndex((r) => r.dataset.select === selected);
  const row = rows[Math.min(rows.length - 1, Math.max(0, at + by))];
  row.focus({ preventScroll: true });
  select(row.dataset.select, { sheet: false, scroll: true });
}

/* ---------- Doing things ---------- */

function compose(kind) {
  const item = itemOf(selected);
  if (!item || !LIVE.includes(item.status)) return;
  composing = kind || draftKinds(item)[0];
  renderPanel(true);
  if (!wide.matches && !document.body.classList.contains("sheet")) openPanel();
  const box = $("draft");
  box.focus();
  const gap = box.value.indexOf("Done: ");
  const end = gap >= 0 ? gap + 6 : box.value.length;
  box.setSelectionRange(end, end);
}

async function post() {
  const item = itemOf(selected);
  const text = $("draft").value.trim();
  if (!text) return toast("Write something first.");
  // Copied before the new tab opens, because a page without focus can't copy.
  if (await copy(text, "Copied. Paste it in the comment box on GitHub.")) window.open(item.url, "_blank", "noopener");
}

function snooze(id, days) {
  const item = itemOf(id);
  if (!item || !["todo", "waiting"].includes(item.status)) return toast("This one is due, so it stays in view.");
  const until = morningIn(days, Date.now());
  mark(id, { until: until.toISOString(), since: new Date().toISOString() });
  selected = null;
  closePanel();
  render();
  toast(`${shortRef(item)} is back ${shortDateTime(until)}, or sooner if it needs you.`, () => { mark(id, { until: null, since: null }); selected = id; render(); });
}

function leaveOut(repo) {
  const kept = report;
  const ignored = settings.ignore;
  settings.ignore = ignoreRepository(settings.ignore, repo);
  const store = () => { if (!settings.sample) { saveSettings(); write(KEY.report, report); } };
  report = { ...report, items: report.items.filter((i) => i.repo.toLowerCase() !== repo.toLowerCase()) };
  store();
  closePanel();
  render();
  toast(`${repo} is left out.`, () => { settings.ignore = ignored; report = kept; store(); render(); });
}

function markSeen() {
  seen = { ...snapshot(report.items, report.now), user: settings.user.toLowerCase() };
  if (!settings.sample) write(KEY.seen, seen);
}

function calendar(items, name) {
  const dated = items.filter((i) => i.due && LIVE.includes(i.status));
  if (!dated.length) return toast("No deadlines to export right now.");
  download(name, toICS({ ...report, items: dated }), "text/calendar");
  toast(dated.length === 1 ? "Calendar event downloaded. Open it to add the reminder." : `${dated.length} deadlines downloaded as a calendar file.`);
}

function toggleTheme() {
  settings.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  if (!settings.sample) saveSettings();
  applyTheme();
}

/* ---------- Clock ---------- */

let minute = new Date().getMinutes();
function tick() {
  if (!report || $("start").hidden === false) return;
  const count = $("count");
  const now = Date.now();
  if (count) {
    const left = +count.dataset.due - now;
    updateCountdown(count, left, motion() && document.visibilityState === "visible");
    count.dataset.tone = left <= 0 ? "overdue" : left <= DAY ? "soon" : "";
  }
  if (new Date(now).getMinutes() === minute) return;
  minute = new Date(now).getMinutes();
  // A deadline or a snooze may have passed since the last minute.
  const woke = [...$("list").querySelectorAll(".g-snoozed .row")].some((el) => !isSnoozed(itemOf(el.dataset.select), marks[el.dataset.select], now));
  if (woke || report.items.some((i) => statusNow(i, now) !== i.status)) render();
  else {
    for (const el of $("list").querySelectorAll(".row-due")) {
      const left = +el.dataset.due - now;
      el.firstElementChild.textContent = left <= 0 ? `${span(-left)} late` : span(left);
    }
    renderBrief(now);
    renderTitle();
    draw();
  }
  remind(now);
}

/** One notification as a deadline gets a day away, and one at three hours. */
async function remind(now) {
  if (!settings.notify || settings.sample || !("Notification" in window) || Notification.permission !== "granted") return;
  const told = read(KEY.told, {});
  let changed = false;
  for (const item of report.items) {
    if (!item.due || !LIVE.includes(item.status)) continue;
    const left = item.due - now;
    const stage = left <= 0 ? null : left <= 3 * HOUR ? 3 : left <= DAY ? 24 : null;
    const key = `${item.id} ${+item.due}`;
    if (!stage || (told[key] && told[key] <= stage)) continue;
    told[key] = stage;
    changed = true;
    const options = { body: `${item.dueWhat} within ${span(left)}.`, tag: key, icon: "app/icon.svg" };
    try { new Notification(shortRef(item), options); } catch {
      navigator.serviceWorker?.ready.then((r) => r.showNotification(shortRef(item), options)).catch(() => {});
    }
  }
  if (changed) write(KEY.told, Object.fromEntries(Object.entries(told).filter(([k]) => Number(k.split(" ").at(-1)) > now)));
}

/* ---------- Jump to ---------- */

let results = [];
let at = 0;

function commands() {
  const item = view === "today" ? itemOf(selected) : null;
  const live = item && LIVE.includes(item.status);
  return [
    live && { name: `Write an update on ${shortRef(item)}`, key: "U", run: () => compose() },
    item && { name: `Open ${shortRef(item)} on GitHub`, key: "O", run: () => window.open(item.url, "_blank", "noopener") },
    live && ["todo", "waiting"].includes(item.status) && { name: `Snooze ${shortRef(item)} until tomorrow`, key: "Z", run: () => snooze(item.id, 1) },
    { name: "Next thread", key: "J", run: () => step(1) },
    { name: "Previous thread", key: "K", run: () => step(-1) },
    { name: "Refresh from GitHub", key: "R", run: load },
    { name: "Go to Today", key: "1", run: () => go("today") },
    { name: "Go to Merged", key: "2", run: () => go("merged") },
    { name: "Copy status as Markdown", run: () => copy(toMarkdown(report), "Status copied as Markdown.") },
    { name: "Copy merged work as Markdown", run: () => copy(mergedMarkdown(report.items), "Merged work copied as Markdown.") },
    { name: "Download every deadline as a calendar", run: () => calendar(report.items, "mergeday-deadlines.ics") },
    { name: "Switch light or dark", run: toggleTheme },
    { name: "Settings", key: ",", run: openSettings },
  ].filter(Boolean);
}

function search() {
  const words = $("paletteInput").value.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (text) => words.every((w) => text.toLowerCase().includes(w));
  const threads = report.items.filter((i) => hit(`${i.title} ${i.id} ${i.labels.join(" ")} ${(marks[i.id] || {}).note || ""}`))
    .map((i) => ({ item: i, name: i.title, run: () => reveal(i.id) }));
  const cmds = commands().filter((c) => hit(c.name));
  results = words.length ? [...threads.slice(0, 8), ...cmds] : [...cmds];
  at = 0;
  $("paletteList").innerHTML = results.length ? results.map((r, i) => `<li id="opt${i}" role="option" data-run="${i}">
    ${r.item ? bullet(r.item.repo) : ""}<span>${esc(r.name)}</span>${r.item ? `<small>${esc(shortRef(r.item))}</small>` : r.key ? `<kbd>${r.key}</kbd>` : ""}</li>`).join("")
    : `<li class="nothing">Nothing matches. Try a project name or a number.</li>`;
  point(0);
}
function point(to) {
  if (!results.length) { $("paletteInput").removeAttribute("aria-activedescendant"); return; }
  at = (to + results.length) % results.length;
  for (const [i, el] of [...$("paletteList").children].entries()) el.setAttribute("aria-selected", String(i === at));
  $("paletteInput").setAttribute("aria-activedescendant", `opt${at}`);
  $(`opt${at}`).scrollIntoView({ block: "nearest" });
}
function run(i) {
  const r = results[i];
  if (!r) return;
  $("palette").close();
  r.run();
}
function openPalette() {
  if (!report || $("tabs").hidden || document.querySelector("dialog[open]")) return;
  closePanel();
  $("paletteInput").value = "";
  $("palette").showModal();
  search();
}
$("paletteInput").addEventListener("input", search);
$("palette").addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); point(at + 1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); point(at - 1); }
  else if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); run(at); }
});
$("paletteList").addEventListener("click", (e) => { const li = e.target.closest("[data-run]"); if (li) run(Number(li.dataset.run)); });
$("palette").addEventListener("click", (e) => { if (e.target === $("palette")) $("palette").close(); });
$("jumpButton").addEventListener("click", openPalette);
if (/Mac|iPhone|iPad/.test(navigator.platform)) $("jumpKey").textContent = "⌘ K";

/* ---------- Events ---------- */

document.addEventListener("click", (event) => {
  for (const menu of document.querySelectorAll(".menu[open]")) if (!menu.contains(event.target)) menu.open = false;
  const t = event.target.closest("[data-select], button, a");
  if (!t || !t.dataset) return;
  const d = t.dataset;
  if (t.closest("#startLines")) return;
  if (d.select) select(d.select);
  else if (d.view) go(d.view);
  else if (d.filter) { filter = filter === d.filter ? null : d.filter; closedGroups.add("covered"); render(); }
  else if (d.group) { closedGroups.has(d.group) ? closedGroups.delete(d.group) : closedGroups.add(d.group); renderList(); }
  else if (d.compose !== undefined) { if (composing) { composing = null; renderPanel(true); $("panel").querySelector("[data-compose]").focus(); } else compose(); }
  else if (d.kind) compose(d.kind);
  else if (d.post !== undefined) post();
  else if (d.snooze) snooze(selected, Number(d.snooze));
  else if (d.wake !== undefined) { mark(selected, { until: null, since: null }); render(); renderPanel(true); }
  else if (d.closePanel !== undefined) { closePanel(); draw(); }
  else if (d.change) reveal(d.change);
  else if (d.seen !== undefined) { markSeen(); $("changes").hidden = true; }
  else if (d.ics) calendar([itemOf(d.ics)], `${d.ics.replace(/[^\w]+/g, "-")}.ics`);
  else if (d.ignoreRepo) leaveOut(d.ignoreRepo);
  else if (d.copyMerged !== undefined) copy(mergedMarkdown(report.items), "Merged work copied as Markdown.");
  else if (d.leaveSample !== undefined) leaveSample();
  else if (d.openSettings !== undefined) openSettings();
});

document.addEventListener("input", (event) => {
  if (event.target.id === "note") mark($("panel").dataset.id, { note: event.target.value.trim() });
  else if (event.target.id === "draft") drafts.set(`${$("panel").dataset.id} ${composing}`, event.target.value);
});
document.addEventListener("change", (event) => { if (event.target.id === "note" && report) renderList(); });

document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
  if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
    const menu = document.querySelector(".menu[open]");
    if (menu) { menu.open = false; menu.firstElementChild.focus(); } else if (document.body.classList.contains("sheet")) { closePanel(); draw(); }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || !report || $("tabs").hidden || document.querySelector("dialog[open]") || e.target.closest("input, textarea, select")) return;
  const today = view === "today";
  const item = today ? itemOf(selected) : null;
  const act = {
    "/": openPalette, 1: () => go("today"), 2: () => go("merged"), r: load, ",": openSettings,
    j: () => today && step(1), k: () => today && step(-1),
    o: () => item && window.open(item.url, "_blank", "noopener"),
    u: () => item && compose(), z: () => item && snooze(item.id, 1),
  }[e.key.toLowerCase()];
  if (act) { e.preventDefault(); act(); }
});

$("startForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const user = $("userInput").value.trim().replace(/^@/, "");
  if (!USER_RE.test(user)) {
    $("startError").textContent = user ? "GitHub usernames use letters, numbers and single hyphens." : "Enter your GitHub username.";
    $("userInput").focus();
    return;
  }
  $("startError").textContent = "";
  settings.user = user;
  settings.sample = false;
  saveSettings();
  open();
});

function leaveSample() {
  settings = { ...loadSettings(), sample: false };
  history.replaceState(null, "", location.pathname);
  applyTheme();
  if (settings.user) open(); else { epoch++; report = null; start(); }
}
$("sampleButton").addEventListener("click", () => { settings.sample = true; open(); scrollTo(0, 0); });
$("refreshButton").addEventListener("click", load);
$("retryButton").addEventListener("click", load);
$("themeButton").addEventListener("click", toggleTheme);
$("avatar").addEventListener("error", () => { $("avatar").hidden = true; $("whoButton").classList.add("bare"); });

/* ---------- Settings dialog ---------- */

function openSettings() {
  closePanel();
  $("setUser").value = settings.user;
  $("setToken").value = getToken();
  $("setRemember").checked = !!localStorage.getItem(KEY.token);
  $("setNotify").checked = settings.notify && "Notification" in window && Notification.permission === "granted";
  $("setNotify").disabled = !("Notification" in window);
  $("setWindowOn").checked = !!settings.window.on;
  $("setLabel").value = settings.window.label || "";
  $("setFrom").value = settings.window.from || "";
  $("setTo").value = settings.window.to || "";
  $("setIgnore").value = settings.ignore.join("\n");
  $("windowFields").hidden = !settings.window.on;
  $("settings").returnValue = "";
  $("settings").showModal();
}
$("whoButton").addEventListener("click", openSettings);
$("failureSettings").addEventListener("click", openSettings);
$("setNotify").addEventListener("change", async () => {
  if (!$("setNotify").checked || Notification.permission === "granted") return;
  if (await Notification.requestPermission() !== "granted") {
    $("setNotify").checked = false;
    toast("Notifications are blocked for this site in your browser.");
  }
});
$("setWindowOn").addEventListener("change", () => {
  $("windowFields").hidden = !$("setWindowOn").checked;
  if ($("setWindowOn").checked && !$("setFrom").value) {
    $("setFrom").value = isoDay(new Date());
    $("setTo").value = isoDay(new Date(Date.now() + 89 * DAY));
  }
});

$("settings").addEventListener("close", () => {
  if ($("settings").returnValue !== "save") return;
  const user = $("setUser").value.trim().replace(/^@/, "");
  if (!USER_RE.test(user)) { toast("That username isn't valid, so nothing was saved."); return; }
  const from = $("setFrom").value;
  const to = $("setTo").value;
  const on = $("setWindowOn").checked;
  if (on && (!from || !to || to < from)) { toast("Pick a start date and an end date after it. Nothing was saved."); return; }
  settings = {
    ...settings, user, sample: false, notify: $("setNotify").checked,
    window: { on, label: $("setLabel").value.trim(), from, to },
    ignore: $("setIgnore").value.split(/\s+/).filter((s) => /^[\w.-]+\/[\w.-]+$/.test(s)),
  };
  setToken($("setToken").value.trim(), $("setRemember").checked);
  saveSettings();
  history.replaceState(null, "", location.pathname);
  open();
});

$("exportIcs").addEventListener("click", () => (report ? calendar(report.items, "mergeday-deadlines.ics") : toast("Load your work first.")));
$("copyMarkdown").addEventListener("click", () => (report ? copy(toMarkdown(report), "Status copied as Markdown.") : toast("Load your work first.")));
$("copyLink").addEventListener("click", () => {
  const q = new URLSearchParams();
  const user = $("setUser").value.trim();
  if (USER_RE.test(user)) q.set("u", user);
  if ($("setWindowOn").checked && $("setFrom").value && $("setTo").value) {
    q.set("from", $("setFrom").value);
    q.set("to", $("setTo").value);
    if ($("setLabel").value.trim()) q.set("label", $("setLabel").value.trim());
  }
  copy(`${location.origin}${location.pathname}?${q}`, "Setup link copied. It doesn't include your token.");
});

/* ---------- Start ---------- */

let startItems = null;
async function start() {
  show("start");
  document.title = "Mergeday";
  const { items } = await sampleReport(new Date());
  startItems = items;
  assignLines(items.map((i) => i.repo));
  drawLines($("startLines"), items, { animate: motion() });
}

let width = 0;
new ResizeObserver(() => {
  const w = document.documentElement.clientWidth;
  if (w === width) return;
  width = w;
  if (!$("start").hidden && startItems) drawLines($("startLines"), startItems);
  else if (report && !$("today").hidden) draw();
}).observe(document.documentElement);

applyTheme();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (!settings.theme) applyTheme(); });
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  tick();
  // Coming back after a while: bring the list up to date right away.
  if (report && !settings.sample && Date.now() - report.now > REFRESH_EVERY) load();
});
setInterval(tick, 1000);
if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register("sw.js").catch(() => {});

if (settings.sample || settings.user) open();
else start();
