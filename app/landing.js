// The start page: one day, from before sunrise until night, that passes as you
// scroll. Without motion each part of the day is a plain section of its own.

import { extractRules, plainText } from "../src/rules.js";
import { DAY, HOUR } from "../src/time.js";
import { $, esc, motion } from "./ui.js";
import { height } from "./sky.js";
import { drawWeek } from "./week.js";
import { calendarHTML, groupsOf, listHTML } from "./views.js";

let items = [];
let ready = false;
let scenes = [];
let shown = 0;
let frame = 0;

const clamp = (n) => Math.min(1, Math.max(0, n));
const ramp = (p, a, b) => clamp((p - a) / (b - a));
const tall = matchMedia("(min-height: 620px)");
const small = matchMedia("(max-width: 939px)");
const pinned = () => motion() && tall.matches;

/* ---------- The passing day ---------- */

// Everything that moves with the scroll is a transform or an opacity on a layer
// of its own, so the browser never has to lay out or repaint the page for it.
let parts = null;
let box = { top: 0, run: 1, w: 0, h: 0 };
const soft = (p, a, b) => { const t = ramp(p, a, b); return t * t * (3 - 2 * t); };
const written = new WeakMap();
function put(el, prop, value) {
  const was = written.get(el) || {};
  if (was[prop] === value) return;
  el.style[prop] = value;
  written.set(el, { ...was, [prop]: value });
}

function measure() {
  const day = $("day");
  box = { top: day.offsetTop, run: Math.max(1, day.offsetHeight - innerHeight), w: innerWidth, h: innerHeight };
}

function place(p) {
  if (!parts || scenes.length < 2) return;
  // Skies change mostly while no text is on screen, so the words stay readable.
  const [, dawn, noon, dusk, late] = parts.skies;
  const morning = soft(p, 0.32, 0.68);
  const evening = soft(p, 4.32, 4.68);
  const fade = (sky, v) => put(sky, "opacity", Math.max(0.001, v).toFixed(3));
  fade(dawn, morning);
  fade(noon, soft(p, 1.3, 1.7));
  fade(dusk, soft(p, 3.3, 3.7));
  fade(late, evening);
  const dark = Math.max(1 - morning, evening).toFixed(3);
  put(parts.stars, "opacity", dark);
  put(parts.nightHills, "opacity", dark);

  const i = Math.min(scenes.length - 2, Math.floor(p));
  const hour = scenes[i].time + (scenes[i + 1].time - scenes[i].time) * soft(p - i, 0.12, 0.88);
  const over = (hour - 6) / 12;
  // The sun keeps to the side with the pictures, so it never passes behind words.
  // On a phone the only free sky is the strip above them.
  const x = small.matches ? 0.12 + over * 0.76 : 0.5 + over * 0.46;
  const y = small.matches ? 38 - height(hour) * 10 : (0.74 - height(hour) * 0.56) * box.h;
  put(parts.sun, "transform", `translate3d(${(x * box.w).toFixed(1)}px, ${y.toFixed(1)}px, 0)`);
  if (small.matches) put(parts.sun, "opacity", Math.min(soft(hour, 5.8, 6.8), 1 - soft(hour, 18.6, 19.5)).toFixed(3));
  put(parts.sun, "visibility", hour > 5.7 && hour < 19.6 ? "visible" : "hidden");
  const moon = p < 2.5 ? soft(p, 0, 0.9) * 0.95 : 0.95 - soft(p, 4.15, 4.95) * 0.95;
  put(parts.moon, "transform", `translate3d(0, ${((small.matches ? moon * -0.25 : moon) * box.h).toFixed(1)}px, 0)`);
  const phase = morning < 0.5 || evening > 0.5 ? "night" : p < 1.5 ? "dawn" : p < 3.5 ? "noon" : "dusk";
  if (document.body.dataset.phase !== phase) document.body.dataset.phase = phase;
  const clock = `${String(Math.floor(hour)).padStart(2, "0")}:${String(Math.floor((hour % 1) * 12) * 5).padStart(2, "0")}`;
  if (parts.clock.textContent !== clock) parts.clock.textContent = clock;

  scenes.forEach(({ el }, n) => {
    const seen = 1 - soft(Math.abs(p - n), 0.2, 0.44);
    // Never quite zero: the browser then draws every scene ahead of time instead
    // of stopping the scroll to draw one as it appears.
    put(el, "opacity", Math.max(0.001, seen).toFixed(3));
    if (el.inert !== seen < 0.3) el.inert = seen < 0.3;
    put(el, "transform", `translate3d(0, ${((n - p) * 110 * (1 - seen)).toFixed(1)}px, 0)`);
    if (seen > 0.6 && !el.classList.contains("on")) play(el);
  });
}

/* A mouse wheel moves the page in steps. Here each step sets a target and the
   page glides to it. Touchpads, touch, keys and the scrollbar stay as they are. */
let target = null;
let lastY = 0;
const glides = () => pinned() && !small.matches && !$("start").hidden;
function onWheel(e) {
  if (!glides() || e.ctrlKey || e.shiftKey || e.defaultPrevented || document.querySelector("dialog[open]")) return;
  const mouse = e.deltaMode === 1 || (e.deltaX === 0 && e.wheelDeltaY && e.wheelDeltaY % 120 === 0);
  if (!mouse) { target = null; return; }
  const field = e.target.closest?.("textarea");
  if (field && field.scrollHeight > field.clientHeight + 1) return;
  e.preventDefault();
  const step = e.deltaMode === 1 ? e.deltaY * 34 : e.deltaY;
  const max = document.documentElement.scrollHeight - innerHeight;
  target = Math.min(max, Math.max(0, (target ?? scrollY) + step));
  lastY = scrollY;
  schedule();
}

let then = 0;
function onFrame(now) {
  frame = 0;
  const dt = Math.min(50, now - then || 16);
  then = now;
  if (!pinned()) { target = null; return; }
  let y = scrollY;
  if (target !== null) {
    // Something else moved the page, such as a key or the scrollbar: let it.
    if (Math.abs(y - lastY) > 3) target = null;
    else {
      y = lastY + (target - lastY) * (1 - Math.exp(-dt / 105));
      if (Math.abs(target - y) < 0.6) { y = target; target = null; }
      scrollTo({ top: y, behavior: "instant" });
      lastY = y;
    }
  }
  const want = clamp((y - box.top) / box.run) * (scenes.length - 1);
  const gap = want - shown;
  // A gliding page is already smooth, so the day follows it closely.
  shown = Math.abs(gap) < 0.0015 ? want : shown + gap * (1 - Math.exp(-dt / (target !== null ? 35 : 90)));
  place(shown);
  if (target !== null || shown !== want) schedule();
}
function schedule() {
  if (frame || $("start").hidden) return;
  if (performance.now() - then > 100) then = performance.now() - 16;
  frame = requestAnimationFrame(onFrame);
}

function layDay() {
  const on = pinned();
  document.documentElement.classList.toggle("pinned", on);
  measure();
  if (on) { place(shown); schedule(); return; }
  for (const { el } of scenes) { el.removeAttribute("style"); el.inert = false; written.delete(el); el.classList.add("on"); }
}

/* ---------- What happens in each scene ---------- */

function play(scene) {
  scene.classList.add("on");
  if (!motion()) return;
  if (scene.querySelector("#demoDraft")) type($("demoDraft"));
  if (scene.querySelector("#demoCount")) spin($("demoCount"));
}

function type(el) {
  const text = el.dataset.text || (el.dataset.text = el.textContent);
  // The full text keeps its space, so nothing below moves while it's typed.
  const start = performance.now();
  const step = (now) => {
    const n = Math.floor((now - start) / 17);
    el.innerHTML = `${esc(text.slice(0, n))}<i class="caret"></i><span class="unwritten">${esc(text.slice(n))}</span>`;
    if (n < text.length) requestAnimationFrame(step); else el.textContent = text;
  };
  requestAnimationFrame(step);
}

function spin(el) {
  const numbers = [...el.querySelectorAll(".unit > :first-child")].map((n) => [n, Number(n.dataset.to || (n.dataset.to = n.textContent))]);
  const start = performance.now() + 700;
  const step = (now) => {
    const t = clamp((now - start) / 900);
    const e = 1 - (1 - t) ** 3;
    for (const [n, to] of numbers) n.textContent = String(Math.round(to * e)).padStart(String(to).length, "0");
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* ---------- Comment reader ---------- */

const TRIES = [
  "Welcome! This issue is now assigned to you.\nYou will have 6 days to complete it.\nPlease read our contributing guide first.",
  "It's yours. A draft PR is due within 24 hours, with an update at least every 2 days, or the issue opens again.",
  "Thanks for picking this up! The limit is 10 issues per person, and I'll review in 2 days.",
];

function long(ms) {
  const [n, unit] = ms % DAY === 0 ? [ms / DAY, "day"] : [ms / HOUR, "hour"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

function readComment() {
  const text = $("readerInput").value;
  const rules = extractRules(text);
  const out = $("readerOut");
  if (!text.trim()) { out.innerHTML = `<p class="reader-none">Paste a comment to read it.</p>`; return; }
  if (!rules.length) {
    out.innerHTML = `<p class="reader-none"><b>No deadline for you here.</b> Mergeday would say that nothing was stated, and leave the clock off.</p>`;
    return;
  }
  // Mark the sentences the rules came from, in the text as it reads.
  let marked = esc(plainText(text).trim());
  for (const q of new Set(rules.map((r) => esc(r.quote)))) marked = marked.replace(q, () => `<mark>${q}</mark>`);
  out.innerHTML = `${rules.map((r) => `<p class="reader-rule"><b>${esc(long(r.ms))}</b><span>${r.kind === "claim" ? "to open a pull request, from when the issue is assigned to you" : "between updates, from your last comment or push"}</span></p>`).join("")}
    <blockquote>${marked}</blockquote>`;
}

/* ---------- Start ---------- */

export function drawStars(svg, count = 70) {
  // The same stars every time: a fixed sequence, not chance.
  let seed = 11;
  const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  svg.innerHTML = Array.from({ length: count }, () => `<circle cx="${(next() * 100).toFixed(2)}%" cy="${(next() * 100).toFixed(2)}%" r="${(0.6 + next() * 1.1).toFixed(2)}"/>`).join("");
}

export function resizeLanding() {
  if (!ready || $("start").hidden) return;
  layDay();
  drawWeek($("startWeek"), items, {});
}

export function showLanding(sampleItems) {
  items = sampleItems;
  if (!ready) {
    ready = true;
    scenes = [...document.querySelectorAll(".scene")].map((el) => ({ el, time: Number(el.dataset.time) }));
    const stage = $("day");
    parts = { skies: stage.querySelectorAll(".skies i"), stars: $("stars"), nightHills: stage.querySelector(".hills.is-night"), sun: $("daySun"), moon: $("dayMoon"), clock: $("dayClock") };
    drawStars($("stars"));
    drawStars($("stars2"));
    $("readerInput").value = TRIES[0];
    readComment();
    $("readerInput").addEventListener("input", readComment);
    $("start").addEventListener("click", (e) => {
      const t = e.target.closest("[data-try]");
      if (t) { $("readerInput").value = TRIES[Number(t.dataset.try)]; readComment(); }
    });
    addEventListener("scroll", () => { if (!$("start").hidden && pinned()) schedule(); }, { passive: true });
    addEventListener("wheel", onWheel, { passive: false });
    tall.addEventListener("change", resizeLanding);
  }
  const groups = groupsOf(items, {}, null, Date.now()).slice(0, 3).map((g) => ({ ...g, items: g.items.slice(0, 2) }));
  $("demoList").innerHTML = listHTML(groups, { marks: {}, selected: null, filter: null, repos: [], closed: new Set(), user: "you" });
  $("demoCal").innerHTML = calendarHTML(items.filter((i) => i.state === "merged"), null, null, 4);
  resizeLanding();
}
