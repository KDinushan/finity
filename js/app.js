// app.js - state, sync and the screens of the phone app.
import * as store from "./store.js";
import { h, icon, toast, sheet, ask, seg, chips, field, nav, readClipboard, pinPad } from "./ui.js";
import {
  SyncError, PSEUDO, buildModel, callBridge, deriveKey, hexId, localDay, localTime, monthTotals, pinHash, rankedCats,
  readCode, readMessage, seal, twin, unseal, can, autoPending, coachNow, swatch, SWATCHES,
} from "./core.js";

const VERSION = "V3.8";
const CLEAN = () => ({ q: "", type: "", acc: "", max: 60 });
const S = { cfg: null, key: null, snap: null, rev: "", ops: [], inbox: [], smsDone: [], prefs: {}, dirty: false, busy: false, again: false,
  error: "", lastOk: 0, tab: "home", locked: false, hiddenAt: 0, later: false, find: CLEAN(), model: null };
const $app = document.getElementById("app"), $sheets = document.getElementById("sheets");
const standalone = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
const isPhone = /iPhone|iPad|iPod/.test(navigator.userAgent);
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const money = (n, digits = 2) => (n < -0.004 ? "-" : "") + S.snap.cur.sym + " " +
  Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const short = (n) => money(n, Math.abs(n) >= 100000 ? 0 : 2);
function parseAmount(t) {
  const n = parseFloat(String(t).replace(/[^\d.]/g, ""));
  return n > 0 && n < 1e12 ? Math.round(n * 100) / 100 : null;
}
function dayLabel(day) {
  if (day === localDay()) return "Today";
  if (day === localDay(new Date(Date.now() - 864e5))) return "Yesterday";
  const [y, m, d] = day.split("-").map(Number), o = { weekday: "short", day: "numeric", month: "short" };
  if (y !== new Date().getFullYear()) o.year = "numeric";
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", o);
}

// ------------------------------------------------------------------ changes and sync
function accRef(name) {
  const a = S.snap.accounts.find((x) => x.name === name);
  return a ? { id: a.id, name: a.name } : { name };
}
const remodel = () => { S.model = S.snap ? buildModel(S.snap, S.ops) : null; };
let soon;

async function addOp(k, uid, v) {
  const last = S.ops.length ? Date.parse(S.ops[S.ops.length - 1].ts) : 0;
  S.ops.push({ id: hexId(12), ts: new Date(Math.max(Date.now(), last + 1)).toISOString(), k, uid, v });
  S.dirty = true;
  remodel();
  render();
  await store.set("ops", S.ops);
  clearTimeout(soon);
  soon = setTimeout(sync, 700);
}

async function sync() {
  if (!S.cfg || !S.key || S.locked) return;
  if (S.busy) { S.again = true; return; }
  S.busy = true;
  S.again = false;
  paintPill();
  const name = "out:" + S.cfg.device, sent = S.ops.length, drop = [...S.smsDone];
  try {
    const puts = S.dirty ? [{ name, data: await seal(S.key, name, JSON.stringify(S.ops)) }] : [];
    const out = await callBridge(S.cfg, { puts, gets: ["pc", "sms:*"], dels: drop, have: { pc: S.rev } });
    if (S.ops.length === sent) S.dirty = false;
    S.smsDone = S.smsDone.filter((n) => !drop.includes(n));
    let fresh = false;
    for (const [n, f] of Object.entries(out.files)) {
      if (!n.startsWith("sms:") || !f.data || S.smsDone.includes(n)) continue;
      try {
        const m = JSON.parse(f.data);
        S.inbox.push({ id: n, at: String(m.at), text: String(m.text) });
        fresh = true;
      } catch (e) { /* not a message */ }
      S.smsDone.push(n);
    }
    if (fresh) S.again = true;                       // kept here first, then removed there
    await Promise.all([store.set("inbox", S.inbox), store.set("smsDone", S.smsDone)]);
    const pc = out.files.pc;
    if (pc && pc.data) {
      const snap = JSON.parse(await unseal(S.key, "pc", pc.data));
      const acked = new Set(snap.acked), before = S.ops.length;
      S.snap = snap;
      S.rev = pc.rev;
      S.ops = S.ops.filter((op) => !acked.has(op.id));
      if (S.ops.length !== before) S.dirty = true;   // the stored list gets shorter with the next sync
      await Promise.all([store.set("snap", S.snap), store.set("rev", S.rev), store.set("ops", S.ops)]);
      applyTheme();
    }
    S.error = "";
    S.lastOk = Date.now();
    if ((pc && pc.data) || fresh) { remodel(); render(); }
  } catch (e) {
    if (!(e instanceof SyncError)) S.error = "Sync stopped: " + e.message;
    else if (e.message === "wrong-password") S.error = "The sync password was changed on the computer. Go to More, then Disconnect, and connect again.";
    else S.error = e.message;
  }
  S.busy = false;
  paintPill();
  if (S.again && !S.error) sync();
}

function pillState() {
  if (S.busy) return ["busy", "Syncing"];
  if (S.error) return ["wait", navigator.onLine ? "Sync problem" : "Offline"];
  if (S.ops.length) return ["wait", `${S.ops.length} waiting`];
  return S.lastOk ? ["ok", "Synced"] : ["", "Not synced yet"];
}
function paintPill() {
  const p = document.getElementById("pill");
  if (!p) return;
  const [cls, text] = pillState();
  p.className = "pill " + cls;
  p.replaceChildren(h("i"), text);
}
function applyTheme() {
  const t = S.snap && S.snap.theme;
  if (!t) return;
  for (const [k, v] of Object.entries(t)) {
    if (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) document.documentElement.style.setProperty("--" + k, v);
  }
  document.documentElement.style.colorScheme = t.is_dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content = t.win_bg;
}

// ------------------------------------------------------------------ entry rows
const LOOK = { Income: ["down", "in", "+"], Expense: ["up", "out", "-"], "Monthly Saving": ["save", "save", ""], Transfer: ["swap", "move", ""] };
function entryRow(r) {
  const [ico, cls, sign] = LOOK[r.type] || LOOK.Transfer;
  const where = r.into ? `${r.acc} to ${r.into}` : r.acc;
  return h("button", { class: "row", onclick: () => openEntry(r) }, h("span", { class: "dot " + cls }, icon(ico)),
    h("span", { class: "mid" }, h("div", { class: "t" }, r.desc || r.cat),
      h("div", { class: "s" }, r.kind === "tr" || !r.desc ? where : `${r.cat}, ${where}`)),
    h("span", { class: "r " + cls }, sign + money(r.amount), r.waiting && h("small", {}, "waiting")));
}
function openEntry(r) {
  if (r.kind === "tr" && (PSEUDO.includes(r.acc) || PSEUDO.includes(r.into))) {
    toast("This one belongs to a deposit or loan. Change it on the computer.");
    return;
  }
  entryForm(r, true);
}

// ------------------------------------------------------------------ the add / edit form
const NEW_CAT = "+new";
const bigAmount = (el) => h("div", { class: "amount" }, h("span", {}, S.snap.cur.sym), h("label", { class: "grow" }, el, h("i")));
function fit(el) {                                   // the box is always as wide as the number; a long number is written smaller
  el.nextSibling.textContent = el.value || "0";
  el.parentNode.style.fontSize = Math.max(22, Math.min(46, 414 / Math.max(1, el.value.length))) + "px";
}
function entryForm(start = {}, editing = false, opts = {}) {
  const live = S.snap.accounts.filter((a) => a.active);
  const plus = (list, name) => (name && !list.some((a) => a.name === name) ? [...list, { name }] : list);   // an archived account stays on its own entries
  const names = (list) => list.map((a) => [a.name, a.name]);
  const f = { type: start.type || "Expense", amount: start.amount ? String(start.amount) : "", acc: start.acc || S.snap.main, into: start.into || "",
    cat: start.cat || "", desc: start.desc || "", date: (start.date || localDay()).slice(0, 10) };
  const isMove = () => f.type === "Transfer" || f.type === "Monthly Saving";

  sheet(opts.title || (editing ? "Change entry" : "New entry"), (body, close) => {
    const amt = h("input", { size: 1, inputMode: "decimal", placeholder: "0", value: f.amount, ariaLabel: "Amount", autocomplete: "off",
      oninput: () => { f.amount = amt.value; fit(amt); }, onchange: () => paint() });
    const big = bigAmount(amt);
    const desc = h("input", { class: "inp", value: f.desc, placeholder: "Shop, person or reason", maxLength: 200, oninput: () => { f.desc = desc.value; } });
    const date = h("input", { class: "inp", type: "date", value: f.date, onchange: () => { f.date = date.value; paint(); } });
    const err = h("div", { class: "err", role: "alert" }), choose = h("div"), note = h("div");
    const pick = (key) => (v) => { f[key] = v; paint(); };

    function paint() {
      const kinds = !editing ? [["Expense", "Expense"], ["Income", "Income"], ["Monthly Saving", "Saving"], ["Transfer", "Move"]]
        : start.kind === "tr" ? [] : [["Expense", "Expense"], ["Income", "Income"], ["Monthly Saving", "Saving"]];
      const parts = [];
      if (kinds.length) parts.push(seg(kinds, f.type, (v) => { f.type = v; f.cat = ""; paint(); }));
      parts.push(h("div", { class: "lab" }, isMove() ? "From" : f.type === "Income" ? "Into account" : "Paid from"),
        chips(names(plus(live, editing ? start.acc : "")), f.acc, pick("acc")));
      if (isMove()) {
        const saving = f.type === "Monthly Saving";
        let targets = live.filter((a) => a.name !== f.acc && (!saving || a.kind === "savings"));
        if (editing && start.into !== f.acc) targets = plus(targets, start.into);
        if (!targets.some((a) => a.name === f.into)) f.into = (targets.find((a) => a.kind === (saving ? "savings" : "cash")) || targets[0] || { name: "" }).name;
        parts.push(h("div", { class: "lab" }, "Into"), chips(names(targets), f.into, pick("into")));
      }
      if (f.type !== "Transfer") {
        const cats = rankedCats(S.snap, S.model, f.type);
        if (f.cat && !cats.includes(f.cat)) cats.unshift(f.cat);
        if (!f.cat) f.cat = cats[0] || "";
        parts.push(h("div", { class: "lab" }, f.type === "Monthly Saving" ? "Savings goal" : "Category"),
          chips([...cats.map((c) => [c, c]), [NEW_CAT, "+ New"]], f.cat, (v) => (v === NEW_CAT ? newCat() : pick("cat")(v))));
      }
      const scrolls = [...choose.querySelectorAll(".chips")].map((c) => c.scrollLeft);
      choose.replaceChildren(...parts);
      const now = choose.querySelectorAll(".chips");
      if (now.length === scrolls.length) now.forEach((c, i) => { c.scrollLeft = scrolls[i]; });

      const bits = [...(opts.notes || [])], n = parseAmount(f.amount);
      const same = !editing && n && twin(S.model, { type: f.type, amount: n, date: f.date });
      if (same) bits.push(`You already have ${money(n)} on this day (${same.desc || same.cat}). Check it is not the same payment.`);
      const loan = !editing && autoPending(S.snap, f.type, f.cat);
      if (loan) bits.push(`This also goes to Pending as ${loan.startsWith("To Receive") ? "money to get back" : "money to pay back"}. Put the person's name in the note.`);
      note.replaceChildren(...bits.map((b) => h("div", { class: "note" }, b)));
    }
    function newCat() {
      sheet("New category", (b, shut) => {
        const inp = h("input", { class: "inp", maxLength: 60, placeholder: "Name" });
        const use = () => { if (inp.value.trim()) { f.cat = inp.value.trim(); paint(); } shut(); };
        b.append(inp, h("div", { class: "btns" }, h("button", { class: "btn main", onclick: use }, "Use it")));
        setTimeout(() => inp.focus(), 300);
      });
    }
    async function save() {
      const n = parseAmount(f.amount), move = isMove();
      err.textContent = !n ? "Enter the amount." : !f.date ? "Pick the date." : move && (!f.into || f.into === f.acc) ? "Pick two different accounts."
        : f.type !== "Transfer" && !f.cat ? "Pick a category." : "";
      if (err.textContent) return;
      let time = editing && start.date.slice(0, 10) === f.date ? start.date.slice(11) : localTime();
      if (time.length === 5) time += ":00";
      const v = { date: `${f.date} ${time || "12:00:00"}`, type: f.type, cat: f.cat, amount: n, desc: f.desc.trim(), acc: accRef(f.acc) };
      if (move) v.into = accRef(f.into);
      const loan = !editing && autoPending(S.snap, f.type, f.cat);
      if (loan) v.auto_pe = hexId();                  // the computer opens the pending item under this id
      close();
      if (opts.saved) opts.saved();
      await addOp(`${f.type === "Transfer" ? "tr" : "tx"}.${editing ? "edit" : "add"}`, editing ? start.uid : hexId(), v);
      toast(editing ? "Changed" : loan ? "Saved, and added to Pending" : "Saved");
    }
    const remove = () => ask("Delete entry?", `${start.desc || start.cat}, ${money(start.amount)}. It is removed from the computer too.`, "Delete", () => {
      close();
      addOp(start.kind + ".del", start.uid, {});
      toast("Deleted");
    });
    body.append(big, note, choose, field("Note", desc), field("Date", date), err,
      editing
        ? h("div", { class: "btns two" }, h("button", { class: "btn bad", onclick: remove }, "Delete"), h("button", { class: "btn main", onclick: save }, "Save"))
        : h("div", { class: "btns" }, h("button", { class: "btn main", onclick: save }, "Save"),
          !opts.title && h("button", { class: "btn", onclick: () => { close(); pasteSheet(); } }, icon("msg"), "Paste a bank message")));
    paint();
    fit(amt);
    if (!editing && !start.amount) setTimeout(() => amt.focus(), 330);
  });
}

// ------------------------------------------------------------------ bank messages
function useMessage(text, saved) {
  const d = readMessage(text, S.snap, S.model);
  if (d.error) { toast(d.error); return false; }
  const notes = [];
  if (!d.sure) notes.push("The message does not say if this is money in or out. Check the type.");
  if (d.guessedAcc) notes.push("The account was not recognised, so your main account is picked. Check it.");
  entryForm(d, false, { title: "From the message", saved, notes });
  return true;
}
function pasteSheet() {
  sheet("Bank message", (body, close) => {
    const box = h("textarea", { class: "inp", placeholder: "Copy the message in the Messages app, then press Paste" });
    body.append(box, h("div", { class: "btns" }, h("button", { class: "btn", onclick: () => readClipboard(box) }, "Paste"),
      h("button", { class: "btn main", onclick: () => { if (useMessage(box.value)) close(); } }, "Read message")),
    h("p"), h("p", { class: "muted small center" }, "The message is read on this phone only."));
  });
}
function inboxSheet() {
  sheet("Bank messages", (body, close) => {
    const drop = async (id) => {
      S.inbox = S.inbox.filter((m) => m.id !== id);
      render();
      await store.set("inbox", S.inbox);
    };
    for (const m of S.inbox) {
      const box = h("div", { class: "card" }, h("p", { class: "small" }, m.text), h("div", { class: "btns two" },
        h("button", { class: "btn", onclick: () => { box.remove(); drop(m.id); if (!S.inbox.length) close(); } }, "Ignore"),
        h("button", { class: "btn main", onclick: () => { if (useMessage(m.text, () => drop(m.id))) close(); } }, "Add")));
      body.append(box, h("p"));
    }
  });
}

// ------------------------------------------------------------------ pending
const owed = (p) => p.type.includes("Receive");
function dueText(p) {
  if (!p.due) return "No due date";
  const utc = (day) => { const [y, m, d] = day.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const days = Math.round((utc(p.due) - utc(localDay())) / 864e5);
  if (days < 0) return `Overdue by ${-days} day${days === -1 ? "" : "s"}`;
  return days === 0 ? "Due today" : days === 1 ? "Due tomorrow" : `Due in ${days} days`;
}
const paidSoFar = (p) => (p.original && p.original - p.amount > 0.005 ? p.original - p.amount : 0);
function pendingRow(p) {
  const cls = owed(p) ? "in" : "out", paid = paidSoFar(p);
  return h("button", { class: "row", onclick: () => pendingMenu(p) }, h("span", { class: "dot " + cls }, icon(owed(p) ? "down" : "up")),
    h("span", { class: "mid" }, h("div", { class: "t" }, p.title), h("div", { class: "s" }, (owed(p) ? "To receive, " : "To pay, ") +
      (paid ? `${money(paid)} paid so far` : dueText(p).toLowerCase()))),
    h("span", { class: "r " + cls }, money(p.amount), p.waiting && h("small", {}, "waiting")));
}
function pendingMenu(p) {
  sheet(p.title, (body, close) => {
    let acc = S.snap.main;
    const part = can(S.snap, "part"), paid = paidSoFar(p);
    const box = h("div"), list = S.snap.accounts.filter((a) => a.active).map((a) => [a.name, a.name]);
    const amt = h("input", { class: "inp", inputMode: "decimal", value: String(p.amount), ariaLabel: "Amount", autocomplete: "off" });
    const err = h("div", { class: "err", role: "alert" });
    const paint = () => box.replaceChildren(chips(list, acc, (v) => { acc = v; paint(); }));
    const settle = () => {
      const n = part ? parseAmount(amt.value) : p.amount;
      if (!n) { err.textContent = "Enter the amount."; return; }
      if (n > p.amount + 0.005) { err.textContent = `That is more than the ${money(p.amount)} still pending.`; return; }
      close();
      const v = { acc: accRef(acc), date: `${localDay()} ${localTime()}`, tx: hexId() };
      if (part && n < p.amount - 0.005) v.amount = n;
      addOp("pe.settle", p.uid, v);
      toast(v.amount ? `${money(n)} logged, ${money(p.amount - n)} still pending` : "Settled");
    };
    const remove = () => ask("Delete?", `${p.title}, ${money(p.amount)}.`, "Delete", () => { close(); addOp("pe.del", p.uid, {}); toast("Deleted"); });
    paint();
    body.append(h("p", { class: "muted" }, `${money(p.amount)} pending. ${paid ? `${money(paid)} of ${money(p.original)} already paid. ` : ""}${dueText(p)}.`),
      part && field(owed(p) ? "Amount received now (less keeps the rest pending)" : "Amount paid now (less keeps the rest pending)", amt),
      h("div", { class: "lab" }, owed(p) ? "Received into" : "Paid from"), box, err,
      h("div", { class: "btns" }, h("button", { class: "btn main", onclick: settle }, owed(p) ? "Money received" : "Bill paid"),
        h("button", { class: "btn", onclick: () => { close(); pendingForm(p); } }, "Change"),
        h("button", { class: "btn bad", onclick: remove }, "Delete")));
  });
}
function pendingForm(p) {
  const f = { type: p ? p.type : "To Pay (Expense)", cat: p ? p.cat : "" };
  sheet(p ? "Change pending" : "New pending", (body, close) => {
    const amt = h("input", { size: 1, inputMode: "decimal", placeholder: "0", value: p ? String(p.amount) : "", ariaLabel: "Amount", autocomplete: "off", oninput: () => fit(amt) });
    const big = bigAmount(amt);
    const title = h("input", { class: "inp", value: p ? p.title : "", maxLength: 120, placeholder: "Person or bill" });
    const due = h("input", { class: "inp", type: "date", value: p ? p.due : "" });
    const err = h("div", { class: "err", role: "alert" }), box = h("div");
    const paint = () => {
      const cats = rankedCats(S.snap, S.model, owed(f) ? "Income" : "Expense");
      if (f.cat && !cats.includes(f.cat)) cats.unshift(f.cat);
      if (!f.cat) f.cat = cats[0] || "";
      box.replaceChildren(seg([["To Pay (Expense)", "To pay"], ["To Receive (Income)", "To receive"]], f.type, (v) => { f.type = v; f.cat = ""; paint(); }),
        h("div", { class: "lab" }, "Category"), chips(cats.map((c) => [c, c]), f.cat, (v) => { f.cat = v; paint(); }));
    };
    const save = () => {
      const n = parseAmount(amt.value);
      if (!n || !title.value.trim()) { err.textContent = "Enter the amount and the name."; return; }
      close();
      addOp(p ? "pe.edit" : "pe.add", p ? p.uid : hexId(), { date: localDay(), type: f.type, title: title.value.trim(), cat: f.cat, amount: n, desc: p ? p.desc : "", due: due.value });
      toast("Saved");
    };
    paint();
    fit(amt);
    body.append(big, box, field("Person or bill", title), field("Due date (optional)", due), err,
      h("div", { class: "btns" }, h("button", { class: "btn main", onclick: save }, "Save")));
  });
}
function pendingSheet() {
  sheet("Pending", (body, close) => body.append(
    S.model.pending.length ? h("div", { class: "list", onclick: close }, S.model.pending.map(pendingRow)) : h("div", { class: "empty" }, "Nothing is pending."),
    h("div", { class: "btns" }, h("button", { class: "btn main", onclick: () => { close(); pendingForm(); } }, "Add pending"))));
}

// ------------------------------------------------------------------ filament spools (3D add-on, v3.8)
const MATERIALS = ["PLA", "PLA+", "PETG", "ABS", "ASA", "TPU", "Nylon", "Resin", "Other"];
const PALETTE = ["white", "cold white", "black", "gray", "silver", "red", "orange", "yellow", "lime", "green", "teal", "sky blue",
  "blue", "navy", "purple", "pink", "brown", "wood", "gold", "transparent"];
const titleCase = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());
function colourDot(sp, big) {
  const hex = swatch(sp.color, sp.hex), d = h("span", { class: "cdot" + (big ? " big" : "") + (hex ? "" : " none") });
  if (hex) d.style.background = hex;
  return d;
}
function spoolRow(sp) {
  const low = sp.left < 150, pct = sp.total > 0 ? Math.round(sp.left / sp.total * 100) : 0;
  return h("button", { class: "row" + (sp.done ? " faint" : ""), onclick: () => spoolForm(sp) }, h("span", { class: "dot" }, colourDot(sp)),
    h("span", { class: "mid" }, h("div", { class: "t" }, sp.name), h("div", { class: "s" }, [sp.material, sp.color].filter(Boolean).join(", ") +
      (sp.done ? ", finished" : ""))),
    h("span", { class: "r" + (low && !sp.done ? " out" : "") }, `${Math.round(sp.left).toLocaleString("en-US")} g`,
      h("small", {}, sp.waiting ? "waiting" : `${pct}% of ${Math.round(sp.total).toLocaleString("en-US")} g`)));
}
function filamentSheet() {
  let all = false;
  sheet("Filament", (body, close) => {
    const box = h("div");
    const paint = () => {
      const list = S.model.spools.filter((s) => all || !s.done), finished = S.model.spools.length - S.model.spools.filter((s) => !s.done).length;
      const grams = S.model.spools.filter((s) => !s.done).reduce((t, s) => t + s.left, 0);
      box.replaceChildren(h("p", { class: "muted" }, `${Math.round(grams).toLocaleString("en-US")} g in stock. Tap a spool to change it.`),
        list.length ? h("div", { class: "list", onclick: close }, list.map(spoolRow)) : h("div", { class: "empty" }, "No spools yet."),
        finished > 0 && h("div", { class: "btns" }, h("button", { class: "btn", onclick: () => { all = !all; paint(); } },
          all ? "Hide finished spools" : `Show finished spools (${finished})`)));
    };
    paint();
    body.append(box, h("div", { class: "btns" }, h("button", { class: "btn main", onclick: () => { close(); spoolForm(); } }, "Add spool")));
  });
}
function spoolForm(sp) {
  const f = sp ? { ...sp } : { name: "", material: "PLA", color: "", hex: "", total: 1000, left: 1000, cost: 0, notes: "", done: false };
  sheet(sp ? "Change spool" : "New spool", (body, close) => {
    const num = (v) => h("input", { class: "inp", inputMode: "decimal", value: v ? String(Math.round(v * 100) / 100) : "", autocomplete: "off" });
    const name = h("input", { class: "inp", value: f.name, maxLength: 80, placeholder: "Brand / spool name" });
    const colour = h("input", { class: "inp", value: f.color, maxLength: 40, placeholder: "Colour name", oninput: () => { f.color = colour.value; f.hex = ""; paint(); } });
    const left = num(f.left), total = num(f.total), cost = num(f.cost);
    const notes = h("input", { class: "inp", value: f.notes, maxLength: 200, placeholder: "Shop, temperature, etc." });
    const err = h("div", { class: "err", role: "alert" }), mats = h("div"), pal = h("div", { class: "palette" }), head = h("div", { class: "spoolhead" });
    function paint() {
      mats.replaceChildren(chips(MATERIALS.map((m) => [m, m]), f.material, (v) => { f.material = v; paint(); }));
      const now = swatch(f.color, f.hex);
      pal.replaceChildren(...PALETTE.map((c) => {
        const b = h("button", { class: "sw" + (now === SWATCHES[c] ? " on" : ""), ariaLabel: titleCase(c),
          onclick: () => { f.hex = SWATCHES[c]; if (!f.color || swatch(f.color) !== SWATCHES[c]) { f.color = titleCase(c); colour.value = f.color; } paint(); } });
        b.style.background = SWATCHES[c];
        return b;
      }));
      head.replaceChildren(colourDot(f, true), h("div", {}, h("b", {}, f.color || "No colour yet"), h("div", { class: "small muted" }, now || "Pick below or type a name")));
    }
    const save = () => {
      const v = { name: name.value.trim(), material: f.material, color: colour.value.trim(), hex: f.hex || "",
        total: parseAmount(total.value) || 1000, left: Math.max(0, parseFloat(String(left.value).replace(/[^\d.]/g, "")) || 0),
        cost: Math.max(0, parseFloat(String(cost.value).replace(/[^\d.]/g, "")) || 0), notes: notes.value.trim() };
      if (!v.name) { err.textContent = "Enter the spool name."; return; }
      if (v.left > v.total) v.left = v.total;
      close();
      if (!sp) {
        addOp("sp.add", hexId(), { ...v, date: localDay() });
        toast("Spool added");
        return;
      }
      const changed = {};
      for (const k of Object.keys(v)) if (String(v[k]) !== String(sp[k] ?? "")) changed[k] = v[k];
      if (f.done !== sp.done) changed.done = f.done;
      if (!Object.keys(changed).length) return;
      addOp("sp.edit", sp.uid, changed);
      toast("Spool changed");
    };
    paint();
    body.append(head, field("Name", name), h("div", { class: "lab" }, "Material"), mats, field("Colour", colour), pal,
      h("div", { class: "two" }, field("Grams left", left), field("Spool size (g)", total)), field(`Price paid (${S.snap.cur.sym})`, cost),
      field("Notes", notes), err,
      sp && h("div", { class: "btns" }, h("button", { class: "btn", onclick: () => { f.done = !f.done; save(); } }, sp.done ? "Back in stock" : "Mark as finished")),
      h("div", { class: "btns" }, h("button", { class: "btn main", onclick: save }, "Save")));
  });
}

// ------------------------------------------------------------------ the Money Coach (v3.8)
const COACH_TONE = { critical: "danger", tight: "warning", watch: "warning", good: "success", new: "info" };
function coachCard() {
  const c = coachNow(S.snap.coach, S.model);
  if (!c) return null;
  const card = h("button", { class: "coach card", onclick: coachSheet },
    h("div", { class: "ctop" }, h("span", { class: "ctag" }, c.label), h("span", { class: "small muted" }, "Money Coach")),
    h("b", {}, money(c.safeDay), h("span", {}, " a day")), h("div", { class: "small muted" }, `Safe to spend ${c.until}`));
  card.querySelector(".ctag").style.color = `var(--${COACH_TONE[c.status]})`;
  return card;
}
function coachSheet() {
  const c = coachNow(S.snap.coach, S.model);
  sheet("Money Coach", (body) => {
    const tag = h("b", { class: "ctag" }, c.label);
    tag.style.color = `var(--${COACH_TONE[c.status]})`;
    const stat = (value, label) => h("div", { class: "card" }, h("span", {}, label), h("b", {}, value));
    body.append(h("p", {}, tag), h("p", { class: "muted" },
      c.status === "critical" ? `Your spendable money does not cover the bills due: short by ${money(-c.free)}.` :
        `You can spend about ${money(c.safeDay)} a day ${c.until}. Your usual is ${money(c.usual_day)} a day.`),
      h("div", { class: "pair" }, stat(money(c.free), "Free after bills"), stat(c.runway === null ? "-" : `${c.runway} days`, "Money lasts")),
      h("h2", {}, "What to do"),
      h("div", { class: "list" }, c.tips.map(([tone, t, text]) => {
        const d = h("span", { class: "tipdot" });
        d.style.background = `var(--${tone})`;
        return h("div", { class: "row tip" }, d, h("span", { class: "mid" }, h("div", { class: "t" }, t), h("div", { class: "s wrap" }, text)));
      })),
      h("p", { class: "small muted center" }, `Worked out on the computer on ${c.made}, from your own entries.`));
  });
}

// ------------------------------------------------------------------ screens
let shownWorth = null;
function countTo(el, value) {
  const from = shownWorth;
  shownWorth = value;
  if (from === null || Math.abs(from - value) < 0.005 || calm()) return;
  const t0 = performance.now();
  const step = (now) => {
    const x = Math.min(1, (now - t0) / 600);
    el.textContent = money(from + (value - from) * (1 - Math.pow(1 - x, 3)));
    if (x < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function home() {
  const m = S.model, t = monthTotals(m, localDay().slice(0, 7)), recent = m.entries.slice(0, 7);
  const week = localDay(new Date(Date.now() + 7 * 864e5)), due = m.pending.filter((p) => p.due && p.due <= week);
  const big = h("div", { class: "big" }, money(m.worth));
  countTo(big, m.worth);
  const stat = (value, label) => h("div", {}, h("b", {}, short(value)), h("span", {}, label));
  return [
    h("div", { class: "head" }, h("h1", {}, "Finity"), h("button", { class: "pill", id: "pill", onclick: statusSheet })),
    h("div", { class: "hero" }, h("div", { class: "label" }, "Total worth"), big,
      h("div", { class: "split" }, stat(m.spendable, "To spend"), stat(m.savings, "Savings"), stat(S.snap.total.fd, "Deposits"))),
    h("div", { class: "pair" }, h("div", { class: "card" }, h("span", {}, "In this month"), h("b", { class: "in" }, short(t.Income))),
      h("div", { class: "card" }, h("span", {}, "Out this month"), h("b", { class: "out" }, short(t.Expense)))),
    coachCard(),
    S.inbox.length > 0 && h("button", { class: "call", onclick: inboxSheet }, icon("msg"),
      h("span", { class: "mid" }, h("b", {}, `${S.inbox.length} bank message${S.inbox.length > 1 ? "s" : ""}`), h("div", { class: "small muted" }, "Tap to check and add"))),
    due.length > 0 && [h("h2", {}, "Due soon"), h("div", { class: "list" }, due.map(pendingRow))],
    h("h2", {}, "Accounts", h("button", { onclick: () => go("accounts") }, "All")),
    h("div", { class: "list" }, m.accounts.filter((a) => a.active).map(accountRow)),
    h("h2", {}, "Recent", h("button", { onclick: () => go("history") }, "All")),
    h("div", { class: "list" }, recent.length ? recent.map(entryRow) : h("div", { class: "empty" }, "Nothing yet. Press + to add your first entry.")),
  ];
}
const KIND = { bank: ["bank", "Bank", "bank"], cash: ["wallet", "Cash", "cash"], ewallet: ["wallet", "App wallet", "info"], savings: ["save", "Savings", "saving"] };
function accountRow(a) {
  const [ico, word, color] = KIND[a.kind] || KIND.bank;
  const dot = h("span", { class: "dot" }, icon(ico));
  dot.style.color = `var(--${color})`;
  return h("button", { class: "row", onclick: () => { go("history", { ...CLEAN(), acc: a.name }); } }, dot,
    h("span", { class: "mid" }, h("div", { class: "t" }, a.name), h("div", { class: "s" }, (a.bank || word) + (a.main ? ", main" : ""))),
    h("span", { class: "r" + (a.balance < -0.004 ? " out" : "") }, money(a.balance)));
}
function historyView() {
  const f = S.find, box = h("div"), types = h("div");
  const paint = () => {
    const q = f.q.toLowerCase();
    const rows = S.model.entries.filter((r) => (!f.type || r.type === f.type) && (!f.acc || r.acc === f.acc || r.into === f.acc) &&
      (!q || `${r.desc} ${r.cat} ${r.acc} ${r.into} ${r.amount}`.toLowerCase().includes(q)));
    const days = new Map();
    for (const r of rows.slice(0, f.max)) {
      const d = r.date.slice(0, 10);
      if (!days.has(d)) days.set(d, []);
      days.get(d).push(r);
    }
    const out = [];
    for (const [d, list] of days) {
      const spent = list.filter((r) => r.type === "Expense").reduce((s, r) => s + r.amount, 0);
      out.push(h("h2", {}, dayLabel(d), spent > 0 && h("span", {}, "-" + money(spent))), h("div", { class: "list" }, list.map(entryRow)));
    }
    if (!rows.length) out.push(h("div", { class: "empty" }, "No entries match."));
    if (rows.length > f.max) out.push(h("div", { class: "btns" }, h("button", { class: "btn", onclick: () => { f.max += 100; paint(); } }, `Show more (${rows.length - f.max} left)`)));
    box.replaceChildren(...out);
  };
  const bar = () => types.replaceChildren(chips([["", "All"], ["Expense", "Expense"], ["Income", "Income"], ["Monthly Saving", "Saving"], ["Transfer", "Moves"]], f.type,
    (v) => { f.type = v; f.max = 60; bar(); paint(); }));
  const sel = h("select", { class: "inp", ariaLabel: "Account", onchange: () => { f.acc = sel.value; f.max = 60; paint(); } },
    h("option", { value: "" }, "All accounts"), S.snap.accounts.map((a) => h("option", { value: a.name }, a.name)));
  sel.value = f.acc;
  bar();
  paint();
  return [h("div", { class: "head" }, h("h1", {}, "History")),
    h("input", { class: "inp", type: "search", placeholder: "Search", value: f.q, oninput: (e) => { f.q = e.target.value; f.max = 60; paint(); } }),
    h("p"), types, h("p"), sel, box];
}
function accountsView() {
  const m = S.model, live = m.accounts.filter((a) => a.active), saving = live.filter((a) => a.kind === "savings");
  const old = m.accounts.filter((a) => !a.active && Math.abs(a.balance) > 0.004), { fds, loans, total } = S.snap;
  const fd = (d) => h("div", { class: "row" }, h("span", { class: "dot" }, icon("lock")),
    h("span", { class: "mid" }, h("div", { class: "t" }, d.bank), h("div", { class: "s" }, `${d.rate}%, ${d.end ? "until " + d.end : "no end date"}`)),
    h("span", { class: "r" }, money(d.amount), h("small", {}, `+${money(d.net)}${d.monthly ? " a month" : ""}`)));
  const loan = (l) => h("div", { class: "row" }, h("span", { class: "dot out" }, icon("bank")),
    h("span", { class: "mid" }, h("div", { class: "t" }, l.name), h("div", { class: "s" }, `EMI ${money(l.emi)}, next ${l.next}`)),
    h("span", { class: "r" }, money(l.left), h("small", {}, `${l.paid} of ${l.of} paid`)));
  return [h("div", { class: "head" }, h("h1", {}, "Accounts")),
    h("h2", {}, "To spend", h("span", {}, money(m.spendable))), h("div", { class: "list" }, live.filter((a) => a.kind !== "savings").map(accountRow)),
    saving.length > 0 && [h("h2", {}, "Savings", h("span", {}, money(m.savings))), h("div", { class: "list" }, saving.map(accountRow))],
    old.length > 0 && [h("h2", {}, "Archived"), h("div", { class: "list" }, old.map(accountRow))],
    fds.length > 0 && [h("h2", {}, "Fixed deposits", h("span", {}, money(total.fd))), h("div", { class: "list" }, fds.map(fd))],
    loans.length > 0 && [h("h2", {}, "Loans", h("span", {}, money(total.loans))), h("div", { class: "list" }, loans.map(loan))],
    fds.length + loans.length > 0 && [h("p"), h("p", { class: "small muted center" }, "Deposits and loans are changed on the computer.")]];
}
function moreView() {
  const n = S.ops.length, lost = n ? `${n} change${n > 1 ? "s have" : " has"} not reached the computer and will be lost. ` : "";
  return [h("div", { class: "head" }, h("h1", {}, "More")),
    h("div", { class: "list" },
      nav("clock", "Pending", "Money to receive and bills to pay", pendingSheet, S.model.pending.length > 0 && h("span", { class: "badge" }, String(S.model.pending.length))),
      nav("msg", "Paste a bank message", "Makes an entry from the text", pasteSheet),
      S.snap.coach && nav("coach", "Money Coach", "How much is safe to spend", coachSheet),
      can(S.snap, "sp") && nav("spool", "Filament", `${S.model.spools.filter((s) => !s.done).length} spools in stock`, filamentSheet)),
    h("h2", {}, "This phone"),
    h("div", { class: "list" }, nav("sync", "Sync", pillState()[1], statusSheet), nav("lock", "PIN lock", S.prefs.pin ? "On" : "Off", pinSheet),
      nav("unlink", "Disconnect", "Removes the data from this phone", () => ask("Disconnect this phone?", lost + "Your data on the computer stays.", "Disconnect", wipe))),
    S.snap.refused.length > 0 && [h("h2", {}, "Not applied on the computer"), h("div", { class: "list" }, S.snap.refused.slice(0, 5).map(([, why]) => h("div", { class: "row small muted" }, why)))],
    h("p"), h("p", { class: "small muted center" }, `FinancePro ${VERSION} by AVIYA`)];
}
function statusSheet() {
  const n = S.ops.length;
  sheet("Sync", (body, close) => body.append(
    h("p", {}, S.error || (n ? `${n} change${n > 1 ? "s" : ""} waiting. The computer takes them when FinancePro is open there.` : "This phone and the computer match.")),
    h("p", { class: "muted small" }, S.lastOk ? "Last sync at " + localTime(new Date(S.lastOk)) : "Not synced since the app was opened."),
    h("div", { class: "btns" }, h("button", { class: "btn main", onclick: () => { close(); sync(); } }, "Sync now"))));
}
async function wipe() {
  await store.clear();
  location.replace(location.pathname);
}

const TABS = [["home", "home", "Home", home], ["history", "list", "History", historyView], null, ["accounts", "wallet", "Accounts", accountsView], ["more", "more", "More", moreView]];
function go(tab, find) {
  S.find = find || CLEAN();
  S.tab = tab;
  render(true);
}
function render(moved = false) {
  if (S.locked) { lockScreen(); return; }
  if (!S.cfg) { gate(); return; }
  if (!S.model) { waitScreen(); return; }
  const old = $app.querySelector(".screen"), focus = document.activeElement;
  if (!moved && old && focus && focus.type === "search") { S.later = true; return; }       // not while the owner is typing
  const top = moved || !old ? 0 : old.scrollTop;
  const [, , , view] = TABS.find((t) => t && t[0] === S.tab);
  const screen = h("main", { class: "screen" + (moved || !old ? "" : " still") }, view());
  const badge = (tab) => tab === "more" && S.model.pending.length > 0 && h("span", { class: "badge" }, String(S.model.pending.length));
  const bar = h("nav", { class: "tabs" }, TABS.map((t) => (t
    ? h("button", { class: "tab" + (t[0] === S.tab ? " on" : ""), onclick: () => go(t[0]) }, icon(t[1]), t[2], badge(t[0]))
    : h("button", { class: "plus", ariaLabel: "Add entry", onclick: () => entryForm() }, icon("plus")))));
  $app.replaceChildren(screen, bar);
  screen.scrollTop = top;
  paintPill();
}
document.addEventListener("focusout", () => {
  if (!S.later) return;
  S.later = false;
  setTimeout(() => render(), 50);
});

// ------------------------------------------------------------------ before the app: install, connect, lock
const logo = () => h("img", { src: "icons/icon-192.png", alt: "" });
function gate() {
  const hit = /c=(FP1-[A-Za-z0-9_-]+)/.exec(location.hash), code = hit ? hit[1] : "";
  if (isPhone && !standalone()) installPage(code);
  else connectPage(code);
}
function installPage(code) {
  const box = h("textarea", { class: "inp", readOnly: true, value: code, hidden: true });
  const copy = h("button", { class: "btn main", onclick: async () => {
    try { await navigator.clipboard.writeText(code); copy.textContent = "Copied"; }
    catch (e) { box.hidden = false; box.select(); }
  } }, "Copy connect code");
  $app.replaceChildren(h("div", { class: "gate" }, logo(), h("h1", {}, "Put Finity on your phone"),
    h("p", { class: "muted" }, "It opens full screen like any app and works without internet."),
    h("ol", { class: "steps" }, code && h("li", {}, "Copy your connect code.", copy, box),
      h("li", {}, "Press the Share button in Safari."), h("li", {}, "Choose Add to Home Screen, then Add."),
      h("li", {}, "Open Finity from the Home Screen" + (code ? " and press Paste." : ".")))));
}
function connectPage(code) {
  const box = h("textarea", { class: "inp", value: code, placeholder: "FP1-...", autocapitalize: "off" });
  const pw = h("input", { class: "inp", type: "password", placeholder: "The one you chose on the computer", autocomplete: "off" });
  const err = h("div", { class: "err", role: "alert" });
  const btn = h("button", { class: "btn main", id: "connect", onclick: connect }, "Connect");
  async function connect() {
    err.textContent = "";
    const link = readCode(box.value);
    if (!link) { err.textContent = "That is not a connect code. On the computer: Phone Sync, then Copy Connect Code."; return; }
    if (!/^https:\/\/script\.google\.com\/|^http:\/\/127\.0\.0\.1[:/]/.test(link.url)) { err.textContent = "That code does not point to Google."; return; }
    if (!pw.value) { err.textContent = "Type the sync password."; return; }
    btn.disabled = true;
    btn.textContent = "Connecting...";
    try {
      const key = await deriveKey(pw.value, link.linkKey);
      const cfg = { url: link.url, linkKey: link.linkKey, device: hexId(6) }, name = "out:" + cfg.device;
      const out = await callBridge(cfg, { gets: ["pc"] });
      if (!out.files.pc) throw new SyncError("The computer has not sent anything yet. Open FinancePro there, go to Phone Sync and press Sync Now.");
      const snap = JSON.parse(await unseal(key, "pc", out.files.pc.data));
      await callBridge(cfg, { puts: [{ name, data: await seal(key, name, "[]") }] });
      Object.assign(S, { cfg, key, snap, rev: out.files.pc.rev, ops: [], lastOk: Date.now() });
      await Promise.all([store.set("cfg", cfg), store.set("key", key), store.set("snap", snap), store.set("rev", S.rev), store.set("ops", [])]);
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
      history.replaceState(null, "", location.pathname);
      applyTheme();
      remodel();
      render(true);
    } catch (e) {
      err.textContent = e.message === "wrong-password" ? "That password is not the one set on the computer." : e.message;
      btn.disabled = false;
      btn.textContent = "Connect";
    }
  }
  $app.replaceChildren(h("div", { class: "gate" }, logo(), h("h1", {}, "Connect to your computer"),
    h("p", { class: "muted" }, "On the computer open FinancePro, then Phone Sync."),
    field("Connect code", box), h("div", { class: "btns" }, h("button", { class: "btn", onclick: () => readClipboard(box) }, "Paste")),
    field("Sync password", pw), err, h("div", { class: "btns" }, btn)));
}
function waitScreen() {
  $app.replaceChildren(h("div", { class: "gate" }, logo(), h("h1", {}, "Almost there"), h("p", { class: "muted" }, S.error || "Getting your entries..."),
    h("div", { class: "btns" }, h("button", { class: "btn main", onclick: async () => { await sync(); render(); } }, "Try again"),
      h("button", { class: "btn bad", onclick: wipe }, "Start over"))));
}
function lockScreen() {
  $sheets.replaceChildren();
  const lost = S.ops.length ? ` ${S.ops.length} change(s) that did not reach the computer will be lost.` : "";
  const forgot = h("button", { class: "btn", onclick: () => ask("Forgot the PIN?",
    "The data on this phone is removed. Then connect again with the code and the sync password." + lost, "Remove and start over", wipe) }, "Forgot PIN");
  const check = async (pin, say) => {
    const left = Math.ceil(((S.prefs.pinWait || 0) - Date.now()) / 1000);
    if (left > 0) { say(`Too many tries. Wait ${left} seconds.`); return; }
    const right = await pinHash(pin, S.prefs.salt) === S.prefs.pin;
    S.prefs.tries = right ? 0 : (S.prefs.tries || 0) + 1;
    if (!right && S.prefs.tries % 5 === 0) S.prefs.pinWait = Date.now() + 30000;
    await store.set("prefs", S.prefs);
    if (!right) { say("That is not the PIN."); return; }
    S.locked = false;
    render(true);
    sync();
  };
  $app.replaceChildren(h("div", { class: "gate lock" }, logo(), pinPad("Enter your PIN", check, forgot)));
}
function pinSheet() {
  if (S.prefs.pin) {
    ask("Turn the PIN off?", "Anyone holding this phone unlocked can then open Finity.", "Turn off", async () => {
      delete S.prefs.pin;
      await store.set("prefs", S.prefs);
      render();
    });
    return;
  }
  let first = "";
  sheet("Set a PIN", (body, close) => body.append(h("div", { class: "center" }, pinPad("Choose 4 digits", async (pin, say) => {
    if (!first) { first = pin; say("Type it again"); return; }
    if (pin !== first) { first = ""; say("Not the same. Choose 4 digits"); return; }
    S.prefs.salt = hexId(16);
    S.prefs.pin = await pinHash(pin, S.prefs.salt);
    await store.set("prefs", S.prefs);
    close();
    render();
    toast("PIN is on");
  })), h("p")));
}

// ------------------------------------------------------------------ start
/** iOS can report the screen of a Home Screen app shorter than it is, which leaves an empty strip below. Use the real height. */
function tall() {
  if (!isPhone || !standalone()) return;
  const upright = innerHeight > innerWidth, miss = screen.height - document.getElementById("probe").getBoundingClientRect().height;
  if (upright && miss > 0 && miss <= 80) document.documentElement.style.setProperty("--h", screen.height + "px");
  else if (!upright) document.documentElement.style.removeProperty("--h");
}
addEventListener("resize", tall);
addEventListener("pageshow", tall);
tall();
async function boot() {
  const keys = ["cfg", "key", "snap", "rev", "ops", "inbox", "smsDone", "prefs"];
  const [cfg, key, snap, rev, ops, inbox, smsDone, prefs] = await Promise.all(keys.map(store.get));
  Object.assign(S, { cfg: cfg || null, key: key || null, snap: snap || null, rev: rev || "", ops: ops || [], inbox: inbox || [], smsDone: smsDone || [], prefs: prefs || {} });
  S.dirty = S.ops.length > 0;
  S.locked = Boolean(S.cfg && S.prefs.pin);
  applyTheme();
  remodel();
  render(true);
  sync();
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { S.hiddenAt = Date.now(); return; }
  if (S.cfg && S.prefs.pin && S.hiddenAt && Date.now() - S.hiddenAt > 60000) { S.locked = true; render(); }
  sync();
});
addEventListener("online", sync);
addEventListener("hashchange", () => { if (!S.cfg) render(); });
setInterval(() => { if (!document.hidden) sync(); }, 60000);
if ("serviceWorker" in navigator) {
  const before = navigator.serviceWorker.controller;         // a new version arrived while the app is open: show it
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (before && !$sheets.children.length) location.reload(); });
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
window.finity = { S, sync, readMessage, entryForm, go, SWATCHES };            // used by the tests on the computer
boot().catch((e) => { $app.textContent = "Finity could not start: " + e.message; });
