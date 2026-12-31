import { collect } from "../src/collect.js";
import { GitHub, GitHubError, storageCache } from "../src/github.js";
import { STATUS, STATUS_LABEL, nextDeadline, summarize } from "../src/model.js";
import { toICS, toMarkdown } from "../src/export.js";
import { DAY, dayEnd, dayStart, isoDay, parts, shortDate, shortDateTime, span } from "../src/time.js";
import { sampleReport } from "./sample.js";
import { ignoreRepository } from "../src/settings.js";

const $ = (id) => document.getElementById(id);
const motion = () => !matchMedia("(prefers-reduced-motion: reduce)").matches;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const USER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const SETTINGS_KEY = "holdfast:settings";
const TOKEN_KEY = "holdfast:token";
const REFRESH_EVERY = 10 * 60_000;

/* ---------- Settings ---------- */

function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"); } catch { /* fresh start */ }
  const s = { user: "", window: { on: false, label: "", from: "", to: "" }, ignore: [], theme: null, remember: false, ...saved };
  const q = new URLSearchParams(location.search);
  if (q.get("u") && USER_RE.test(q.get("u"))) s.user = q.get("u");
  if (q.get("from") && q.get("to")) s.window = { on: true, label: q.get("label") || "", from: q.get("from"), to: q.get("to") };
  s.sample = q.get("sample") === "1";
  return s;
}
function saveSettings() {
  const { sample, ...rest } = settings;
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(rest));
}
function getToken() {
  return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || "";
}
function setToken(token, remember) {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  if (token) (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
}
function activeWindow() {
  const w = settings.window;
  if (!w || !w.on || !w.from || !w.to) return null;
  const start = dayStart(w.from);
  const end = dayEnd(w.to);
  if (!start || !end || end < start) return null;
  return { start, end, label: w.label.trim() || "your event" };
}

/* ---------- Theme ---------- */

function applyTheme() {
  const dark = settings.theme ? settings.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/* ---------- Small UI helpers ---------- */

let toastTimer;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), 2600);
}
function show(section) {
  for (const id of ["start", "report", "failure"]) $(id).hidden = id !== section;
}
function progress(fraction) {
  const bar = $("progress");
  bar.classList.toggle("on", fraction !== null);
  bar.firstElementChild.style.width = `${Math.round((fraction ?? 1) * 100)}%`;
}
function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function copy(text, done) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast("Copying isn't allowed here. Select and copy it by hand.");
  }
}

/* ---------- Loading ---------- */

let settings = loadSettings();
let report = null;
let previous = new Map();
let loading = false;
let refreshTimer = null;

function skeleton(text) {
  $("hero").innerHTML = `<div class="skel" aria-hidden="true"><i class="big"></i><i></i><i></i><i></i><i></i></div>`;
  $("window").innerHTML = "";
  $("warnings").innerHTML = "";
  $("groups").innerHTML = `<p class="loading-text" id="loadingText">${esc(text)}</p>`;
}

async function load({ quiet = false } = {}) {
  if (loading) return;
  loading = true;
  $("refreshButton").classList.add("spinning");
  $("barTools").hidden = false;
  $("sampleNote").hidden = !settings.sample;
  if (!report || !quiet) {
    show("report");
    skeleton(settings.sample ? "Building the sample…" : `Finding @${settings.user}'s pull requests and claimed issues…`);
  }
  progress(0.05);
  try {
    if (settings.sample) {
      report = await sampleReport(new Date());
      setWho("you", null);
    } else {
      const github = new GitHub({ token: getToken(), cache: storageCache(localStorage) });
      // The profile only adds the avatar and exact spelling. If it can't be read
      // for any reason other than "no such user", carry on without it.
      const profile = await github.user(settings.user).catch((error) => {
        if (error.kind === "missing") throw new GitHubError(`There's no GitHub user called @${settings.user}.`, { kind: "user" });
        if (error.kind === "rate" || error.kind === "auth") throw error;
        return { login: settings.user, avatar_url: null };
      });
      setWho(profile.login, profile.avatar_url);
      report = await collect(github, {
        user: profile.login,
        window: activeWindow(),
        ignore: settings.ignore,
        onProgress: ({ phase, done, total }) => {
          const f = phase === "search" ? 0.12 : 0.15 + 0.85 * (total ? done / total : 1);
          progress(f);
          const text = $("loadingText");
          if (text && phase === "threads") text.textContent = `Reading comments for deadlines: ${done} of ${total} threads`;
        },
      });
    }
    render(report);
    show("report");
  } catch (error) {
    fail(error);
  } finally {
    loading = false;
    progress(null);
    $("refreshButton").classList.remove("spinning");
    scheduleRefresh();
  }
}

function setWho(login, avatar) {
  $("whoName").textContent = `@${login}`;
  const img = $("avatar");
  if (avatar) { img.src = `${avatar}${avatar.includes("?") ? "&" : "?"}s=48`; img.hidden = false; } else img.hidden = true;
  $("whoButton").classList.toggle("bare", !avatar);
}

function fail(error) {
  const kind = error && error.kind;
  $("failureTitle").textContent = {
    rate: "GitHub's hourly limit is used up",
    user: "That username didn't work",
    auth: "The token was refused",
    network: "Couldn't reach GitHub",
  }[kind] || "Couldn't load your work";
  let text = error && error.message ? error.message : "Something went wrong while reading from GitHub.";
  if (kind === "rate") {
    text += error.resetAt ? ` It resets at ${error.resetAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "";
    text += " Add a read-only token in settings to get 5,000 requests an hour.";
  }
  $("failureText").textContent = text;
  show("failure");
  $("foot").hidden = true;
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  if (settings.sample || !settings.user) return;
  refreshTimer = setTimeout(() => {
    if (document.visibilityState === "visible") load({ quiet: true });
    else scheduleRefresh();
  }, REFRESH_EVERY);
}

/* ---------- Rendering ---------- */

function receipt(rule) {
  if (!rule) return "";
  const where = rule.thread ? rule.thread.split("/").pop() : "";
  const when = rule.at ? `, ${shortDate(rule.at)}` : "";
  const link = rule.url ? ` <a href="${esc(rule.url)}" target="_blank" rel="noopener">See the comment</a>` : "";
  return `<figure class="receipt"><q>${esc(rule.quote)}</q>
    <figcaption>${esc(rule.author)}${where ? ` on ${esc(where)}` : ""}${esc(when)}.${link}</figcaption></figure>`;
}

function ruleFor(item) {
  const kind = /pull request/i.test(item.dueWhat || "") ? "claim" : "update";
  const matching = item.rules.filter((r) => r.kind === kind);
  // The strictest rule decides the date; among equals, quote the newest statement of it.
  const newer = (a, b) => (b.at ? +new Date(b.at) : 0) > (a.at ? +new Date(a.at) : 0);
  return (matching.length ? matching : item.rules)
    .reduce((best, r) => (!best || r.ms < best.ms || (r.ms === best.ms && newer(best, r)) ? r : best), null);
}

function countdownHTML(ms) {
  const p = parts(ms);
  const unit = (value, label, key, pad) =>
    `<span class="unit"><span data-k="${key}">${digits(pad ? String(value).padStart(2, "0") : String(value))}</span><span class="lbl">${label}</span></span>`;
  const out = [];
  if (p.days) out.push(unit(p.days, p.days === 1 ? "day" : "days", "d", false));
  out.push(unit(p.hours, "h", "h", !!p.days));
  out.push(unit(p.minutes, "m", "m", true));
  if (!p.days) out.push(unit(p.seconds, "s", "s", true));
  return out.join("");
}
const digits = (s) => [...s].map((c) => `<span class="digit"><span>${c}</span></span>`).join("");

function renderHero(r) {
  const s = r.summary;
  const tallies = [
    ["overdue", "Overdue", s.overdue],
    ["soon", "Due within a day", s.soon],
    ["move", "Your move", s.yourMove],
    ["wait", "Open pull requests", s.open],
    ["done", r.window ? `Merges that count for ${r.window.label}` : "Merged", r.window ? s.counted : s.merged],
  ].filter(([k, , n]) => n || ["move", "wait", "done"].includes(k));
  const tally = `<ul class="tally">${tallies.map(([k, label, n]) => `<li class="t-${k}"><span>${esc(label)}</span><b>${n}</b></li>`).join("")}</ul>`;

  const next = r.next;
  if (!next) {
    const quiet = s.open || s.claims
      ? "Nothing on your open work has a running deadline. Projects that don't state one are listed below without a countdown."
      : "You have no open pull requests or assigned issues right now.";
    $("hero").className = "hero hero-calm";
    $("hero").innerHTML = `<div><p class="hero-kicker">Next deadline</p><p class="count">None running</p><p class="hero-sub">${esc(quiet)}</p></div><div>${tally}</div>`;
    return;
  }
  const left = next.due - Date.now();
  const tone = left <= 0 ? "overdue" : left <= DAY ? "soon" : "";
  const kicker = left <= 0
    ? `<strong>Overdue.</strong> ${esc(next.dueWhat)} on ${esc(next.id)}`
    : `<strong>${esc(next.dueWhat)}</strong> on ${esc(next.id)}`;
  const rule = ruleFor(next);
  const proof = rule
    ? receipt(rule)
    : `<p class="receipt-none">This date comes from your event window, not from a comment.</p>`;
  $("hero").className = "hero";
  $("hero").innerHTML = `
    <div>
      <p class="hero-kicker">${kicker}</p>
      <p class="count" id="heroCount" data-due="${+next.due}" data-tone="${tone}" aria-label="${esc(left <= 0 ? `Overdue by ${span(-left)}` : `${span(left)} left`)}">${countdownHTML(left)}</p>
      <p class="hero-what"><a href="${esc(next.url)}" target="_blank" rel="noopener">${esc(next.title)}</a></p>
      <p class="hero-sub">${left <= 0 ? "Was due" : "Due"} ${esc(shortDateTime(next.due))}, your time. ${esc(next.headline)}.</p>
      ${proof}
      <div class="hero-actions">
        <a class="primary" href="${esc(next.url)}" target="_blank" rel="noopener">Open on GitHub</a>
        <button class="quiet" type="button" data-ics="${esc(next.id)}">Add to calendar</button>
      </div>
    </div>
    <div>${tally}</div>`;
}

function renderWindow(r) {
  const w = r.window;
  if (!w) { $("window").innerHTML = ""; return; }
  const total = w.end - w.start;
  const now = Date.now();
  const at = (d) => Math.min(100, Math.max(0, ((d - w.start) / total) * 100));
  const dayNo = Math.floor((now - w.start) / DAY) + 1;
  const days = Math.round(total / DAY);
  const status = now < w.start ? `Starts ${shortDate(w.start)}, in ${span(w.start - now)}`
    : now > w.end ? `Ended ${shortDate(w.end)}` : `Day ${dayNo} of ${days}`;
  const merged = r.items.filter((i) => i.state === "merged" && i.mergedAt);
  const inside = merged.filter((i) => i.counts);
  const outside = merged.filter((i) => i.counts === false);
  const dots = merged.map((i) => {
    const out = i.counts === false;
    const title = `${i.id}, merged ${shortDate(i.mergedAt)}${out ? ", outside the window" : ""}`;
    return `<span class="track-dot${out ? " out" : ""}" data-x="${at(i.mergedAt)}" title="${esc(title)}" role="img" aria-label="${esc(title)}"></span>`;
  }).join("");
  const todayLeft = at(now);
  $("window").innerHTML = `
    <div class="window-head">
      <h2>${esc(w.label)}: ${esc(status)}</h2>
      <p>${inside.length} merge${inside.length === 1 ? "" : "s"} count${outside.length ? `, ${outside.length} landed outside the dates` : ""}</p>
    </div>
    <div class="track">
      <span class="track-line"></span><span class="track-done" id="trackDone"></span>
      ${now >= w.start && now <= w.end ? `<span class="track-today" data-x="${todayLeft}" title="Today"></span>` : ""}
      ${dots}
    </div>
    <div class="track-ends"><span>${esc(shortDate(w.start))}</span><span>${esc(shortDate(w.end))}</span></div>`;
  // Positions are set here, not in markup, so the page's strict style policy holds.
  for (const el of $("window").querySelectorAll("[data-x]")) el.style.left = `${el.dataset.x}%`;
  const fill = $("trackDone");
  const target = `${todayLeft}%`;
  if (motion()) requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = target; }));
  else fill.style.width = target;
}

function renderWarnings(r) {
  $("warnings").innerHTML = r.warnings.slice(0, 3).map((w) =>
    `<p class="warn">${esc(w)}${/token/.test(w) ? ` <button class="link" type="button" data-open-settings>Add a token</button>` : ""}</p>`).join("");
}

function dueHTML(item) {
  if (!item.due || !["overdue", "soon", "todo", "waiting"].includes(item.status)) return "";
  const left = item.due - Date.now();
  return `<span class="row-due" data-due="${+item.due}"><b>${left <= 0 ? `${span(-left)} late` : `in ${span(left)}`}</b><span>${esc(shortDateTime(item.due))}</span></span>`;
}

const STATE_LABEL = { draft: "Draft", open: "Open", merged: "Merged", closed: "Closed", claimed: "Assigned" };

function rowHTML(item) {
  const seen = new Set();
  const newestFirst = [...item.rules].sort((a, b) => (b.at ? +new Date(b.at) : 0) - (a.at ? +new Date(a.at) : 0));
  const receipts = newestFirst.filter((r) => !seen.has(r.quote) && seen.add(r.quote)).slice(0, 3).map(receipt).join("");
  const notes = item.notes.length ? `<ul>${item.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : "";
  const detailId = `d-${item.id.replace(/[^\w]/g, "-")}`;
  return `
    <li class="row" data-id="${esc(item.id)}" data-status="${item.status}">
      <button class="row-main" type="button" aria-expanded="false" aria-controls="${detailId}">
        <span class="row-title">${esc(item.title)}</span>
        <span class="row-meta"><span class="ref">${esc(item.id)}</span><span class="state">${STATE_LABEL[item.state] || item.state}</span></span>
        <span class="row-what">${esc(item.headline)}</span>
        ${dueHTML(item)}
      </button>
      <div class="row-more" id="${detailId}"><div><div class="row-detail">
        ${receipts || (item.kind === "issue" || item.state === "open" || item.state === "draft" ? `<p class="hint">No deadline stated in this thread${item.kind === "pr" ? " or the issue it closes" : ""}.</p>` : "")}
        ${notes}
        <div class="row-links">
          <a class="quiet" href="${esc(item.url)}" target="_blank" rel="noopener">Open on GitHub</a>
          ${item.due && item.status !== "done" ? `<button class="quiet" type="button" data-ics="${esc(item.id)}">Add to calendar</button>` : ""}
          <button class="quiet" type="button" data-ignore-repo="${esc(item.repo)}">Leave this repo out</button>
        </div>
      </div></div></div>
    </li>`;
}

const openGroups = new Set(["overdue", "soon", "todo", "waiting"]);

function renderGroups(r) {
  if (!r.items.length) {
    $("groups").innerHTML = `<div class="empty"><h2>Nothing to track yet</h2>
      <p>No open pull requests or assigned issues for @${esc(r.user)}. When a project assigns you an issue, it shows up here with its deadline.</p></div>`;
    return;
  }
  $("groups").innerHTML = STATUS.map((status) => {
    const items = r.items.filter((i) => i.status === status);
    if (!items.length) return "";
    const open = openGroups.has(status);
    return `<section class="group" data-group="${status}">
      <h2><button class="group-toggle" type="button" aria-expanded="${open}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
        ${esc(STATUS_LABEL[status])} <span class="n">${items.length}</span></button></h2>
      <div class="group-body${open ? "" : " closed"}"><ul class="rows">${items.map(rowHTML).join("")}</ul></div>
    </section>`;
  }).join("");
}

function renderFoot(r) {
  const foot = $("foot");
  foot.hidden = false;
  if (settings.sample) {
    $("footText").textContent = "Sample data with made-up projects. Nothing was read from GitHub.";
    return;
  }
  const core = r.rate && r.rate.core;
  const left = core ? ` ${core.remaining} of ${core.limit} GitHub requests left this hour.` : "";
  $("footText").textContent = `Read from GitHub at ${new Date(r.now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.${left} `
    + "Holdfast runs in this browser and only talks to api.github.com. Refreshes every 10 minutes while open.";
}

function render(r) {
  // Remember where every row sat, so changes can glide instead of jump.
  const before = new Map([...document.querySelectorAll(".row")].map((el) => [el.dataset.id, el.getBoundingClientRect().top]));
  renderHero(r);
  renderWindow(r);
  renderWarnings(r);
  renderGroups(r);
  renderFoot(r);
  if (motion() && before.size) {
    for (const el of document.querySelectorAll(".row")) {
      const old = before.get(el.dataset.id);
      if (old == null) continue;
      const dy = old - el.getBoundingClientRect().top;
      if (Math.abs(dy) > 2) el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }
  for (const el of document.querySelectorAll(".row")) {
    const was = previous.get(el.dataset.id);
    if (was && was !== el.dataset.status) el.classList.add("flash");
  }
  previous = new Map(r.items.map((i) => [i.id, i.status]));
}

/* ---------- Live countdown ---------- */

function setDigits(container, text) {
  const current = [...container.querySelectorAll(".digit")];
  if (current.length !== text.length) { container.innerHTML = digits(text); return; }
  [...text].forEach((c, i) => {
    const holder = current[i];
    if (holder.textContent === c) return;
    holder.innerHTML = `<span>${c}</span>`;
    if (motion()) holder.firstElementChild.animate(
      [{ transform: "translateY(-55%)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 260, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  });
}

function tick() {
  const hero = $("heroCount");
  if (hero) {
    const left = +hero.dataset.due - Date.now();
    const p = parts(left);
    const wantDays = !!p.days;
    const hasDays = !!hero.querySelector('[data-k="d"]');
    if (wantDays !== hasDays) hero.innerHTML = countdownHTML(left);
    else {
      const set = (k, v) => { const el = hero.querySelector(`[data-k="${k}"]`); if (el) setDigits(el, v); };
      if (p.days) set("d", String(p.days));
      set("h", p.days ? String(p.hours).padStart(2, "0") : String(p.hours));
      set("m", String(p.minutes).padStart(2, "0"));
      set("s", String(p.seconds).padStart(2, "0"));
    }
    const tone = left <= 0 ? "overdue" : left <= DAY ? "soon" : "";
    if (hero.dataset.tone !== tone) hero.dataset.tone = tone;
  }
  for (const el of document.querySelectorAll(".row-due")) {
    const left = +el.dataset.due - Date.now();
    const b = el.firstElementChild;
    const text = left <= 0 ? `${span(-left)} late` : `in ${span(left)}`;
    if (b.textContent !== text) b.textContent = text;
  }
}

/* ---------- Events ---------- */

document.addEventListener("click", (event) => {
  const t = event.target.closest("button, a");
  if (!t) return;
  if (t.matches(".row-main")) {
    const row = t.closest(".row");
    const open = !row.classList.contains("open");
    row.classList.toggle("open", open);
    t.setAttribute("aria-expanded", String(open));
  } else if (t.matches(".group-toggle")) {
    const group = t.closest(".group");
    const body = group.querySelector(".group-body");
    const open = body.classList.contains("closed");
    body.classList.toggle("closed", !open);
    t.setAttribute("aria-expanded", String(open));
    open ? openGroups.add(group.dataset.group) : openGroups.delete(group.dataset.group);
  } else if (t.dataset.ics && report) {
    const item = report.items.find((i) => i.id === t.dataset.ics);
    download(`${item.id.replace(/[^\w]+/g, "-")}.ics`, toICS({ ...report, items: [item] }), "text/calendar");
    toast("Calendar event downloaded. Open it to add the reminder.");
  } else if (t.dataset.ignoreRepo && report) {
    const repo = t.dataset.ignoreRepo;
    if (!settings.sample) {
      settings.ignore = ignoreRepository(settings.ignore, repo);
      saveSettings();
      toast(`${repo} added to repositories to skip.`);
    }
    const rows = [...document.querySelectorAll(".row")].filter((row) => report.items.find((item) => item.id === row.dataset.id)?.repo.toLowerCase() === repo.toLowerCase());
    if (motion()) {
      rows.forEach((row) => {
        row.classList.add("leaving");
        row.addEventListener("transitionend", (event) => {
          if (event.propertyName === "opacity") removeIgnoredRows(repo);
        }, { once: true });
      });
      setTimeout(() => removeIgnoredRows(repo), 240);
    } else removeIgnoredRows(repo);
  } else if (t.hasAttribute("data-open-settings")) {
    openSettings();
  }
});

function removeIgnoredRows(repo) {
  if (!report) return;
  report.items = report.items.filter((item) => item.repo.toLowerCase() !== repo.toLowerCase());
  report.summary = summarize(report.items, report.window);
  report.next = nextDeadline(report.items, report.now);
  render(report);
}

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
  load();
});

$("sampleButton").addEventListener("click", () => { settings.sample = true; load(); });
$("leaveSample").addEventListener("click", () => {
  settings.sample = false;
  history.replaceState(null, "", location.pathname);
  if (settings.user) load();
  else { report = null; $("barTools").hidden = true; $("foot").hidden = true; show("start"); $("userInput").focus(); }
});
$("refreshButton").addEventListener("click", () => load({ quiet: true }));
$("retryButton").addEventListener("click", () => load());
$("themeButton").addEventListener("click", () => {
  settings.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  $("themeButton").setAttribute("aria-label", settings.theme === "dark" ? "Switch to light" : "Switch to dark");
  saveSettings();
  applyTheme();
});

/* ---------- Settings dialog ---------- */

function openSettings() {
  $("setUser").value = settings.user;
  $("setToken").value = getToken();
  $("setRemember").checked = !!localStorage.getItem(TOKEN_KEY);
  $("setWindowOn").checked = !!settings.window.on;
  $("setLabel").value = settings.window.label || "";
  $("setFrom").value = settings.window.from || "";
  $("setTo").value = settings.window.to || "";
  $("setIgnore").value = settings.ignore.join("\n");
  syncWindowFields();
  $("settings").showModal();
}
function syncWindowFields() {
  $("windowFields").classList.toggle("off", !$("setWindowOn").checked);
}
$("whoButton").addEventListener("click", openSettings);
$("failureSettings").addEventListener("click", openSettings);
$("setWindowOn").addEventListener("change", () => {
  syncWindowFields();
  if ($("setWindowOn").checked && !$("setFrom").value) {
    const today = new Date();
    $("setFrom").value = isoDay(today);
    $("setTo").value = isoDay(new Date(today.getTime() + 89 * DAY));
  }
});

$("settings").addEventListener("close", () => {
  if ($("settings").returnValue !== "save") return;
  const user = $("setUser").value.trim().replace(/^@/, "");
  if (!USER_RE.test(user)) { toast("That username isn't valid, so nothing was saved."); return; }
  const from = $("setFrom").value;
  const to = $("setTo").value;
  const on = $("setWindowOn").checked && !!from && !!to;
  if ($("setWindowOn").checked && (!from || !to || to < from)) { toast("Pick a start date and an end date after it."); return; }
  settings.user = user;
  settings.window = { on, label: $("setLabel").value.trim(), from, to };
  settings.ignore = $("setIgnore").value.split(/\s+/).map((s) => s.trim()).filter((s) => /^[\w.-]+\/[\w.-]+$/.test(s));
  settings.sample = false;
  setToken($("setToken").value.trim(), $("setRemember").checked);
  saveSettings();
  history.replaceState(null, "", location.pathname);
  load();
});

$("exportIcs").addEventListener("click", () => {
  if (!report) return toast("Load your work first.");
  const count = report.items.filter((i) => i.due && i.status !== "done" && i.status !== "info").length;
  if (!count) return toast("No deadlines to export right now.");
  download("holdfast-deadlines.ics", toICS(report), "text/calendar");
  toast(`${count} deadline${count === 1 ? "" : "s"} downloaded as a calendar file.`);
});
$("copyMarkdown").addEventListener("click", () => {
  if (!report) return toast("Load your work first.");
  copy(toMarkdown(report), "Status copied as Markdown.");
});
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

$("avatar").addEventListener("error", () => { $("avatar").hidden = true; $("whoButton").classList.add("bare"); });

applyTheme();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (!settings.theme) applyTheme(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tick(); });
setInterval(tick, 1000);

if (settings.sample || settings.user) load();
else { show("start"); $("userInput").focus(); }
