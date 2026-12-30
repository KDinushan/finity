// ui.js - small building blocks: elements, icons, sheets, chips, the PIN pad.

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k in el) el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
}

const ICONS = {          // fixed drawings, never data
  home: "M4 11l8-7 8 7v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z", list: "M5 6h14M5 12h14M5 18h9", plus: "M12 5v14M5 12h14",
  wallet: "M6 6h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM4 10h16M15.5 14.5h1",
  more: "M6 12h.01M12 12h.01M18 12h.01", up: "M12 19V5M6 11l6-6 6 6", down: "M12 5v14M6 13l6 6 6-6", swap: "M4 9h14l-4-4M20 15H6l4 4",
  save: "M12 3v10M8 9l4 4 4-4M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4", x: "M6 6l12 12M18 6L6 18", chev: "M9 6l6 6-6 6",
  msg: "M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4z", clock: "M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1z",
  sync: "M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5", bank: "M4 10l8-5 8 5zM6 10v7M10 10v7M14 10v7M18 10v7M4 20h16",
  unlink: "M9 15l6-6M11 6l1-1a4 4 0 0 1 6 6l-1 1M13 18l-1 1a4 4 0 0 1-6-6l1-1",
  spool: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 3v6M21 12h-6",
  coach: "M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H10l-5 4v-4H6a2 2 0 0 1-2-2zM8 12l3-3 2 2 3-3",
};
const SVG = "http://www.w3.org/2000/svg";
export function icon(name) {
  const s = document.createElementNS(SVG, "svg"), p = document.createElementNS(SVG, "path");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  p.setAttribute("d", ICONS[name]);
  if (name === "more") s.style.strokeWidth = 3;
  s.append(p);
  return s;
}

let toastTimer;
export function toast(text) {
  const t = document.getElementById("toast");
  t.textContent = text;
  t.className = "on";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ""), 2600);
}

export function sheet(title, build) {
  const veil = h("div", { class: "veil", onclick: (e) => e.target === veil && close() });
  let gone = false;
  const close = () => {
    if (gone) return;
    gone = true;
    veil.classList.add("bye");
    setTimeout(() => veil.remove(), 200);
  };
  const body = h("div");
  veil.append(h("div", { class: "sheet", role: "dialog", ariaLabel: title }, h("div", { class: "grab" }),
    h("div", { class: "top" }, h("b", {}, title), h("button", { onclick: close, ariaLabel: "Close" }, icon("x"))), body));
  build(body, close);
  document.getElementById("sheets").append(veil);
  return close;
}

export function ask(title, text, yes, run) {
  sheet(title, (body, close) => body.append(h("p", { class: "muted" }, text),
    h("div", { class: "btns" }, h("button", { class: "btn bad", onclick: () => { close(); run(); } }, yes),
      h("button", { class: "btn", onclick: close }, "Cancel"))));
}

export const seg = (options, value, pick) => h("div", { class: "seg" }, options.map(([v, label]) =>
  h("button", { class: v === value ? "on" : "", ariaPressed: String(v === value), onclick: () => pick(v) }, label)));

export const chips = (options, value, pick) => h("div", { class: "chips" }, options.map(([v, label]) =>
  h("button", { class: "chip" + (v === value ? " on" : ""), ariaPressed: String(v === value), onclick: () => pick(v) }, label)));

export const field = (label, input) => h("label", { class: "f" }, h("span", {}, label), input);

export const nav = (ico, title, sub, go, extra) => h("button", { class: "row", onclick: go }, h("span", { class: "dot" }, icon(ico)),
  h("span", { class: "mid" }, h("div", { class: "t" }, title), sub && h("div", { class: "s" }, sub)), extra, h("span", { class: "chev" }, icon("chev")));

export async function readClipboard(into) {
  try {
    into.value = await navigator.clipboard.readText();
    into.dispatchEvent(new Event("input"));
  } catch (e) {
    toast("Press and hold in the box, then Paste");
    into.focus();
  }
}

/** A 4-digit pad. done(pin, say) runs on the fourth digit; say(text) changes the line above. */
export function pinPad(title, done, foot) {
  let pin = "";
  const beads = h("div", { class: "beads" }), msg = h("p", { class: "muted", role: "status" }, title);
  const paint = () => beads.replaceChildren(...[0, 1, 2, 3].map((i) => h("i", { class: i < pin.length ? "on" : "" })));
  const press = async (k) => {
    if (k === "del") pin = pin.slice(0, -1);
    else if (pin.length < 4) pin += k;
    paint();
    if (pin.length < 4) return;
    const p = pin;
    await new Promise((r) => setTimeout(r, 120));
    pin = "";
    await done(p, (t) => { msg.textContent = t; });
    paint();
  };
  paint();
  return [msg, beads, h("div", { class: "pad" }, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"].map((k) =>
    h("button", { class: k === "" ? "none" : "", onclick: () => press(k), ariaLabel: k === "del" ? "Delete" : k }, k === "del" ? "⌫" : k))), foot];
}
