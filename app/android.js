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
      if (dialog) dialog.close();
      else if (document.querySelector(".menu[open]") || document.body.classList.contains("sheet")) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      } else if (document.body.dataset.at === "merged") document.querySelector('[data-view="today"]').click();
      else return false;
      return true;
    },
  };

  // The system bars take the colours of the page next to them.
  const theme = document.querySelector('meta[name="theme-color"]');
  let last = "";
  const paint = () => {
    const css = getComputedStyle(document.documentElement);
    const start = document.body.dataset.at === "start";
    const bars = [start ? css.getPropertyValue("--night") : theme.content, css.getPropertyValue(start ? "--night" : "--sheet")].map((c) => c.trim());
    if (bars.join() === last) return;
    last = bars.join();
    phone.bars(...bars);
  };
  const watch = new MutationObserver(paint);
  watch.observe(theme, { attributes: true });
  watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-sky"] });
  watch.observe(document.body, { attributes: true, attributeFilter: ["data-at"] });
  paint();

  // Keep the field being typed in above the keyboard.
  addEventListener("resize", () => {
    const field = document.activeElement;
    if (field.matches("input, textarea")) setTimeout(() => field.scrollIntoView({ block: "center" }), 60);
  });

  // The app has no web address of its own to share.
  $("copyLink").closest(".set-row").hidden = true;
  $("setNotify").closest(".set-row").querySelector("small").textContent = "Also when Mergeday is closed, from the last time it read GitHub.";
}
