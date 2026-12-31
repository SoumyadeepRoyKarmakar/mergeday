// What fingers do: drag the detail sheet away and, in the Android app, pull the
// page down to read GitHub again. Browsers have a pull of their own.

import { phone } from "./android.js";
import { $, motion } from "./ui.js";

const AWAY = 96;      // Drag the sheet this far, or flick it, and it closes.
const PULL = 72;      // Pull the page this far to refresh.
const EASE = "cubic-bezier(.2,.8,.2,1)";

/** Follow one finger that starts moving down while `may` allows it. */
function pullDown(el, may, { move, end }) {
  let from = null, on = false, dy = 0, last = 0, speed = 0;
  el.addEventListener("touchstart", (e) => {
    from = e.touches.length === 1 && may(e) ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    on = false; dy = speed = 0; last = e.timeStamp;
  }, { passive: true });
  el.addEventListener("touchmove", (e) => {
    if (!from) return;
    const x = e.touches[0].clientX - from.x, y = e.touches[0].clientY - from.y;
    if (!on) {
      if (Math.abs(x) < 6 && Math.abs(y) < 6) return;
      if (y <= Math.abs(x)) { from = null; return; }
      on = true;
    }
    if (e.cancelable) e.preventDefault();
    const to = Math.max(0, y);
    speed = (to - dy) / Math.max(1, e.timeStamp - last);
    last = e.timeStamp;
    move(dy = to);
  }, { passive: false });
  const stop = (e) => { if (on) end(dy, e.type === "touchend" ? speed : 0); from = null; on = false; };
  el.addEventListener("touchend", stop);
  el.addEventListener("touchcancel", stop);
}

export function touch({ close, refresh, busy }) {
  const panel = $("panel");
  pullDown(panel, (e) => document.body.classList.contains("sheet") && !e.target.closest("textarea, input")
    && (panel.scrollTop <= 0 || !!e.target.closest("header")), {
    move(dy) { panel.style.setProperty("--drag", `${dy}px`); panel.classList.add("dragged"); },
    end(dy, speed) {
      panel.classList.remove("dragged");
      if (dy > AWAY || (speed > 0.5 && dy > 24)) {
        close();
        setTimeout(() => panel.style.removeProperty("--drag"), 240);
        return;
      }
      panel.style.removeProperty("--drag");
      if (motion()) panel.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 260, easing: EASE });
    },
  });

  if (!phone) return;
  // A sun that comes up as you pull, and goes round while GitHub answers.
  const sun = Object.assign(document.createElement("div"), { className: "pull", innerHTML: `<svg viewBox="0 0 48 34"><path class="m-sun" d="M9 19a15 15 0 0 1 30 0z"/><path class="m-line" d="M2 19h44"/></svg>` });
  sun.setAttribute("aria-hidden", "true");
  document.body.append(sun);
  let ready = false;
  const raise = (dy) => sun.style.setProperty("--up", Math.min(1, dy / PULL).toFixed(3));
  const at = () => document.body.dataset.at;
  pullDown($("main"), (e) => scrollY <= 0 && ["today", "merged"].includes(at()) && !busy()
    && !document.body.classList.contains("sheet") && !e.target.closest(".filters, .mix"), {
    move(finger) {
      const dy = finger * 0.45;
      sun.classList.add("on");
      raise(dy);
      if (dy >= PULL !== ready) { ready = !ready; if (ready) phone.tick(); }
    },
    async end() {
      if (!ready) { sun.classList.remove("on"); raise(0); return; }
      ready = false;
      sun.classList.add("busy");
      await Promise.all([refresh(), new Promise((r) => setTimeout(r, 700))]);
      sun.classList.remove("on", "busy");
      raise(0);
    },
  });
}
