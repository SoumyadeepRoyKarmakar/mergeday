// The settings window. Each section shows its current value in the menu, and
// every change is saved as it's made.

import { phone as android } from "./android.js";
import { GitHub } from "../src/github.js";
import { LEADS, ignoreRepository, isRepository, isUser, makeBackup, readBackup } from "../src/settings.js";
import { DAY, dayEnd, dayStart, isoDay, shortDate } from "../src/time.js";
import { LIVE } from "../src/desk.js";
import { $, bullet, copy, download, esc, toast } from "./ui.js";

const LEAD_NAME = { 72: "3 days", 24: "1 day", 3: "3 hours", 1: "1 hour" };
const phone = matchMedia("(max-width: 719px)");
const canNotify = "Notification" in window;
let app = null;      // What the page lends us: settings, report, and ways to act on them.
let before = "";     // What was loaded from GitHub with, to know if it has to load again.
let repos = [];
let sure = null;

const loadedWith = () => JSON.stringify([app.settings.user, app.settings.sample, app.settings.window, app.settings.ignore, app.token()]);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const notifying = () => app.settings.notify && canNotify && Notification.permission === "granted";

/* ---------- The menu of sections ---------- */

function summaries() {
  const s = app.settings;
  const w = s.window;
  return {
    account: s.user ? `@${s.user}${app.token() ? ", with token" : ""}` : "Not set",
    look: `${{ light: "Light", dark: "Dark" }[s.theme] || "Same as device"}${s.calm ? ", no motion" : ""}`,
    reminders: notifying() ? LEADS.filter((h) => s.leads.includes(h)).map((h) => LEAD_NAME[h]).join(", ") : "Off",
    projects: s.ignore.length ? `${s.ignore.length} left out` : "All shown",
    event: w.on && w.from && w.to ? `${shortDate(dayStart(w.from))} to ${shortDate(dayStart(w.to))}` : "Off",
    keys: "Work without the mouse",
    data: "Export, back up, clear",
  };
}
function drawRail() {
  const text = summaries();
  for (const b of $("settingsRail").querySelectorAll("[data-pane]")) b.querySelector("small").textContent = text[b.dataset.pane];
}

function saved() {
  app.save();
  drawRail();
  const el = $("settingsSaved");
  el.textContent = "Saved";
  el.getAnimations().forEach((a) => a.cancel());
  el.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: 1800, fill: "forwards" });
}

function showPane(name, focus = true) {
  const box = $("settings");
  box.dataset.open = name || "";
  for (const p of box.querySelectorAll(".pane")) p.hidden = p.id !== `pane-${name}`;
  for (const b of $("settingsRail").querySelectorAll("[data-pane]")) {
    if (b.dataset.pane === name) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
  }
  $("settingsPanes").scrollTop = 0;
  resetClear();
  if (focus && phone.matches) (name ? $("settingsBack") : $("settingsRail").querySelector("[data-pane]")).focus();
}

/* ---------- Filling in ---------- */

function drawLimit(core) {
  $("limit").hidden = !core;
  if (!core) return;
  $("limitText").textContent = `${core.remaining.toLocaleString("en")} of ${core.limit.toLocaleString("en")} GitHub requests left${core.resetAt ? ` until ${new Date(core.resetAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}`;
  $("limitBar").style.width = `${(core.remaining / core.limit) * 100}%`;
}

function drawProjects() {
  const off = new Set(app.settings.ignore.map((r) => r.toLowerCase()));
  const open = (repo) => (app.report?.items || []).filter((i) => i.repo.toLowerCase() === repo.toLowerCase() && LIVE.includes(i.status)).length;
  $("projectList").innerHTML = repos.map((repo) => {
    const on = !off.has(repo.toLowerCase());
    return `<li class="${on ? "" : "is-off"}"><label class="set-row">${bullet(repo)}<span class="set-text"><b>${esc(repo)}</b><small>${on ? (open(repo) ? count(open(repo), "open thread") : "Nothing open") : "Left out"}</small></span>
      <input class="switch" type="checkbox" value="${esc(repo)}"${on ? " checked" : ""}></label></li>`;
  }).join("");
  $("projectsNone").hidden = !!repos.length;
}

function fill() {
  const s = app.settings;
  $("setUser").value = s.user;
  $("setUserError").textContent = $("setTokenNote").textContent = $("setSkipError").textContent = "";
  $("setToken").value = app.token();
  $("setRemember").checked = app.remembered();
  drawLimit(!s.sample && app.report?.rate?.core);

  for (const r of document.getElementsByName("setTheme")) r.checked = r.value === (s.theme || "");
  for (const r of document.getElementsByName("setSky")) r.checked = r.value === (s.sky || "");
  for (const r of document.getElementsByName("setMap")) r.checked = r.value === String(s.map || "");
  $("setMotion").checked = !s.calm;

  $("setNotify").checked = notifying();
  $("setNotify").disabled = !canNotify;
  for (const c of document.getElementsByName("setLead")) c.checked = s.leads.includes(Number(c.value));
  $("setQuiet").checked = s.quiet.on;
  $("setQuietFrom").value = s.quiet.from;
  $("setQuietTo").value = s.quiet.to;
  $("setMorning").value = s.morning;

  $("setWindowOn").checked = s.window.on;
  $("setLabel").value = s.window.label;
  $("setFrom").value = s.window.from;
  $("setTo").value = s.window.to;
  $("setGoal").value = s.window.goal || "";
  $("setWindowError").textContent = "";

  const known = s.sample ? [] : (app.report?.items || []).map((i) => i.repo);
  const seen = new Set();
  repos = [...known, ...s.ignore].filter((r) => !seen.has(r.toLowerCase()) && seen.add(r.toLowerCase())).sort((a, b) => a.localeCompare(b));
  $("projectsNone").textContent = s.sample ? "You're looking at sample data. Your own projects appear here once you add your username." : "Projects appear here once your work has loaded.";
  drawProjects();
  toggles();
  drawRail();
}

/** Options that only matter while their switch is on. */
function toggles() {
  $("notifyMore").hidden = !$("setNotify").checked;
  $("quietTimes").hidden = !$("setQuiet").checked;
  $("windowFields").hidden = !$("setWindowOn").checked;
}

export function openSettings(pane) {
  app.beforeOpen();
  before = loadedWith();
  fill();
  $("settings").showModal();
  showPane(pane || (phone.matches ? "" : "account"), false);
}

/* ---------- Changing things ---------- */

function changeUser() {
  const user = $("setUser").value.trim().replace(/^@/, "");
  $("setUserError").textContent = isUser(user) ? "" : "That isn't a GitHub username, so the old one stays.";
  if (!isUser(user) || (user === app.settings.user && !app.settings.sample)) return;
  app.settings.user = user;
  app.settings.sample = false;
  saved();
}

function changeWindow() {
  const from = $("setFrom").value;
  const to = $("setTo").value;
  const on = $("setWindowOn").checked;
  const wrong = on && (!from || !to || dayEnd(to) < dayStart(from));
  $("setWindowError").textContent = wrong ? "Pick a start date, and an end date after it." : "";
  if (wrong) return;
  const goal = Math.floor(Number($("setGoal").value));
  app.settings.window = { on, label: $("setLabel").value.trim(), from, to, goal: goal > 0 && goal < 1000 ? goal : null };
  saved();
}

async function changeNotify() {
  if ($("setNotify").checked && Notification.permission !== "granted" && await Notification.requestPermission() !== "granted") {
    $("setNotify").checked = false;
    toast(android ? "Allow notifications for Mergeday in Android's settings first." : "Notifications are blocked for this site in your browser.");
  }
  app.settings.notify = $("setNotify").checked;
  toggles();
  saved();
}

function skip(repo) {
  app.settings.ignore = ignoreRepository(app.settings.ignore, repo);
  if (!repos.some((r) => r.toLowerCase() === repo.toLowerCase())) repos = [...repos, repo].sort((a, b) => a.localeCompare(b));
}

const CHANGE = {
  setUser: changeUser,
  setToken: () => { app.setToken($("setToken").value.trim(), $("setRemember").checked); $("setTokenNote").textContent = ""; saved(); },
  setRemember: () => { app.setToken($("setToken").value.trim(), $("setRemember").checked); saved(); },
  setMotion: () => { app.settings.calm = !$("setMotion").checked; app.look(); saved(); },
  setNotify: changeNotify,
  setQuiet: () => { app.settings.quiet.on = $("setQuiet").checked; toggles(); saved(); },
  setQuietFrom: () => { app.settings.quiet.from = $("setQuietFrom").value || "22:00"; saved(); },
  setQuietTo: () => { app.settings.quiet.to = $("setQuietTo").value || "08:00"; saved(); },
  setMorning: () => { app.settings.morning = $("setMorning").value || "09:00"; app.redraw(); saved(); },
  setWindowOn: () => {
    toggles();
    if ($("setWindowOn").checked && !$("setFrom").value) {
      $("setFrom").value = isoDay(new Date());
      $("setTo").value = isoDay(new Date(Date.now() + 89 * DAY));
    }
    changeWindow();
  },
  setLabel: changeWindow, setFrom: changeWindow, setTo: changeWindow, setGoal: changeWindow,
};
const CHANGE_GROUP = {
  setTheme: (el) => { app.settings.theme = el.value || null; app.look(); saved(); },
  setSky: (el) => { app.settings.sky = el.value || null; app.look(); saved(); },
  setMap: (el) => { app.settings.map = Number(el.value) || null; app.look(); saved(); },
  setLead: (el) => {
    const on = [...document.getElementsByName("setLead")].filter((c) => c.checked).map((c) => Number(c.value));
    if (!on.length) { el.checked = true; toast("Keep at least one, or switch reminders off."); return; }
    app.settings.leads = on;
    saved();
  },
};

async function checkToken() {
  const button = $("checkToken");
  const note = $("setTokenNote");
  button.disabled = true;
  note.textContent = "Asking GitHub.";
  try {
    const token = $("setToken").value.trim();
    const { resources } = await new GitHub({ token }).get("/rate_limit");
    note.textContent = token ? "The token works." : "No token yet. Public work still loads, within a lower limit.";
    drawLimit({ ...resources.core, resetAt: resources.core.reset * 1000 });
  } catch (error) { note.textContent = error.message; }
  button.disabled = false;
}

async function restore(file) {
  const data = file.size < 2e6 ? readBackup(await file.text()) : null;
  if (!data) { toast("That file isn't a Mergeday backup. Nothing was changed."); return; }
  app.restore(data);
  fill();
  app.look();
  toast(`Restored your settings and ${count(Object.keys(data.marks).length, "note or snooze", "notes and snoozes")}.`);
}

function resetClear() {
  clearTimeout(sure);
  sure = null;
  $("clearAll").textContent = "Clear";
  $("clearAll").classList.remove("is-sure");
}
function clearAll() {
  if (!sure) {
    $("clearAll").textContent = "Clear everything?";
    $("clearAll").classList.add("is-sure");
    sure = setTimeout(resetClear, 6000);
    return;
  }
  resetClear();
  app.clear();
  before = loadedWith();
  $("settings").close();
}

const loaded = (then) => (app.report ? then(app.report) : toast("Load your work first."));
const CLICK = {
  settingsClose: () => $("settings").close(),
  settingsBack: () => showPane(""),
  checkToken,
  testNotify: () => app.notify("Mergeday", { body: "Reminders look like this.", tag: "test" }),
  addSkip: () => {
    const repo = $("setSkip").value.trim().replace(/^https:\/\/github\.com\//, "").replace(/\/$/, "");
    $("setSkipError").textContent = isRepository(repo) ? "" : "Write it as owner/repo.";
    if (!isRepository(repo)) return;
    skip(repo);
    $("setSkip").value = "";
    drawProjects();
    saved();
  },
  exportIcs: () => loaded(() => app.calendar()),
  copyMarkdown: () => loaded(() => app.markdown()),
  copyLink: () => {
    const { user, window: w } = app.settings;
    const q = new URLSearchParams();
    if (user) q.set("u", user);
    if (w.on && w.from && w.to) {
      q.set("from", w.from);
      q.set("to", w.to);
      if (w.label) q.set("label", w.label);
      if (w.goal) q.set("goal", w.goal);
    }
    copy(`${location.origin}${location.pathname}?${q}`, "Setup link copied. It doesn't include your token.");
  },
  backUp: () => { const kept = download(`mergeday-${isoDay(new Date())}.json`, makeBackup(app.settings, app.marks(), Date.now()), "application/json"); toast(kept ? "Backup downloaded. It doesn't include your token." : "The backup couldn't be saved."); },
  restoreFile: () => $("restoreInput").click(),
  clearAll,
};

export function initSettings(host) {
  app = host;
  const box = $("settings");
  box.addEventListener("click", (e) => {
    if (e.target === box) { box.close(); return; }
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.pane) showPane(b.dataset.pane); else CLICK[b.id]?.();
  });
  box.addEventListener("change", (e) => {
    const el = e.target;
    if (el.id === "restoreInput") { if (el.files[0]) restore(el.files[0]); el.value = ""; }
    else if (el.closest("#projectList")) {
      if (el.checked) app.settings.ignore = app.settings.ignore.filter((r) => r.toLowerCase() !== el.value.toLowerCase());
      else skip(el.value);
      drawProjects();
      [...$("projectList").querySelectorAll("input")].find((i) => i.value === el.value)?.focus();
      saved();
    } else (CHANGE[el.id] || CHANGE_GROUP[el.name])?.(el);
  });
  $("setSkip").addEventListener("keydown", (e) => { if (e.key === "Enter") CLICK.addSkip(); });
  box.addEventListener("close", () => { if (loadedWith() !== before && (app.settings.user || app.settings.sample)) app.reload(); });
  phone.addEventListener("change", () => { if (box.open && !phone.matches && !box.dataset.open) showPane("account", false); });
}
