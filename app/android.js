// Inside the Android app, the phone does what a browser would. Loaded first, so
// the rest of the app finds a Notification like any other. Does nothing on the web.

export const phone = window.MergedayAndroid || null;

if (phone) {
  const $ = (id) => document.getElementById(id);
  let answered = () => {};
  window.Notification = class {
    static get permission() { return phone.mayNotify() ? "granted" : "default"; }
    static requestPermission() {
      return new Promise((resolve) => { answered = () => resolve(phone.mayNotify() ? "granted" : "denied"); phone.askNotify(); });
    }
    constructor(title, { body = "", tag = title } = {}) { phone.notify(title, body, tag); }
  };

  window.mergedayPhone = {
    answered: () => answered(),
    /** Close what is open. False means there is nothing left to go back from. */
    back() {
      const dialog = [...document.querySelectorAll("dialog[open]")].at(-1);
      if (dialog?.dataset.open && matchMedia("(max-width: 719px)").matches) $("settingsBack").click();
      else if (dialog) dialog.close();
      else if (document.querySelector(".menu[open]") || document.body.classList.contains("sheet")) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      } else if (document.body.dataset.at === "merged") document.querySelector('[data-view="today"]').click();
      else return false;
      return true;
    },
  };

  // The system bars take the colours of the page next to them.
  document.documentElement.dataset.app = "android";
  const theme = document.querySelector('meta[name="theme-color"]');
  /** The colour with the dimming behind a sheet on top, as in app.css. */
  const shade = (hex) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.45 + [11, 23, 51][(i - 1) / 2] * 0.55).toString(16).padStart(2, "0")).join("")}`;
  /** On the start page: the colour that meets this edge of the screen. */
  const beside = (y) => {
    const night = getComputedStyle(document.documentElement).getPropertyValue("--night").trim();
    let el = document.elementFromPoint(innerWidth / 2, y);
    if (!el || el.closest(".side, .last")) return night;
    if (el.closest(".day")) {
      const { phase = "night" } = document.body.dataset;
      return phase === "night" ? night : getComputedStyle(document.documentElement).getPropertyValue(y ? "--hill3" : `--${phase}`).trim();
    }
    for (; el; el = el.parentElement) {
      const { backgroundColor: c } = getComputedStyle(el);
      const n = c.match(/[\d.]+/g).map(Number);
      if (n[3] === undefined || n[3] > 0.99) return `#${n.slice(0, 3).map((v) => Math.round(c.startsWith("color") ? v * 255 : v).toString(16).padStart(2, "0")).join("")}`;
    }
    return night;
  };
  let last = "";
  const paint = () => {
    const css = getComputedStyle(document.documentElement);
    const { at } = document.body.dataset;
    const color = (name, el) => (el ? getComputedStyle(el) : css).getPropertyValue(name).trim();
    const settings = $("settings");
    const sheet = color("--sheet");
    let bars = at === "start" ? [beside(0), beside(innerHeight - 1)] : [theme.content, at === "failure" ? color("--to", document.querySelector(".sky")) : sheet];
    if (settings.open) bars = settings.dataset.open ? [sheet, sheet] : [color("--well"), color("--well")];
    else if ($("palette").open) bars = [sheet, sheet];
    else if (document.body.classList.contains("sheet")) bars = [shade(bars[0]), sheet];
    if (bars.join() === last) return;
    last = bars.join();
    phone.bars(...bars);
  };
  const watch = new MutationObserver(paint);
  watch.observe(theme, { attributes: true });
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-sky"] });
  watch.observe(document.body, { attributes: true, attributeFilter: ["data-at", "data-phase", "class"] });
  for (const id of ["settings", "palette"]) watch.observe($(id), { attributes: true, attributeFilter: ["open", "data-open"] });
  paint();

  // Keep the field being typed in above the keyboard.
  addEventListener("resize", () => {
    const field = document.activeElement;
    if (field.matches("input, textarea")) setTimeout(() => field.scrollIntoView({ block: "center" }), 60);
  });

  let waiting = false;
  addEventListener("scroll", () => {
    if (waiting || document.body.dataset.at !== "start") return;
    waiting = true;
    setTimeout(() => { waiting = false; paint(); }, 120);
  }, { passive: true });
  // The launch screen goes once there's a view behind it.
  const look = setInterval(() => {
    if (!document.querySelector("#start:not([hidden]), #today:not([hidden]), #failure:not([hidden])")) return;
    clearInterval(look);
    setTimeout(() => phone.ready(), 150);
  }, 30);

  // The app has no web address of its own to share.
  $("copyLink").closest(".set-row").hidden = true;
  const say = (id, title, text) => {
    const row = $(id).closest(".set-row");
    if (title) row.querySelector("b").textContent = title;
    row.querySelector("small").textContent = text;
  };
  say("setRemember", "", "Otherwise it goes when you close the app.");
  say("clearAll", "Clear this app", "Removes everything here, including the token. GitHub is untouched.");
  $("setNotify").closest(".set-row").querySelector("small").textContent = "Also when Mergeday is closed, from the last time it read GitHub.";
}
