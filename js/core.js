// core.js - the parts with no screen: locks, the bridge, the books, the bank message reader.
// The envelope and op formats are shared with sync_bridge.py / sync_core.py on the computer.

// ------------------------------------------------------------------ small helpers
const te = new TextEncoder(), td = new TextDecoder();
export const hexId = (bytes = 8) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");

function toB64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const localDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const localTime = (d = new Date()) =>
  [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");

export class SyncError extends Error {}

// ------------------------------------------------------------------ locks
export async function deriveKey(password, linkKey) {
  const base = await crypto.subtle.importKey("raw", te.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: te.encode("finity-sync|" + linkKey), iterations: 300000 },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function seal(key, name, text) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(name) }, key, te.encode(text)));
  const all = new Uint8Array(12 + body.length);
  all.set(iv); all.set(body, 12);
  return "F1." + toB64(all);
}

export async function unseal(key, name, sealed) {
  if (!String(sealed).startsWith("F1.")) throw new SyncError("The computer uses a newer format. Close and reopen Finity.");
  try {
    const all = fromB64(sealed.slice(3));
    return td.decode(await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: all.subarray(0, 12), additionalData: te.encode(name) }, key, all.subarray(12)));
  } catch (e) {
    throw new SyncError("wrong-password");
  }
}

export function readCode(text) {
  const m = /FP1-([A-Za-z0-9_-]+)/.exec(String(text || ""));
  if (!m) return null;
  try {
    const d = JSON.parse(td.decode(fromB64(m[1].replace(/-/g, "+").replace(/_/g, "/"))));
    return d.u && d.k ? { url: d.u, linkKey: d.k } : null;
  } catch (e) {
    return null;
  }
}

export async function pinHash(pin, salt) {
  const base = await crypto.subtle.importKey("raw", te.encode(pin), "PBKDF2", false, ["deriveBits"]);
  return toB64(new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: te.encode(salt), iterations: 200000 }, base, 256)));
}

// ------------------------------------------------------------------ the bridge
export async function callBridge(cfg, { puts = [], gets = [], dels = [], have = {} }) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 30000);
  let raw;
  try {
    const res = await fetch(cfg.url, {
      method: "POST", body: JSON.stringify({ key: cfg.linkKey, puts, gets, dels, have }),
      headers: { "Content-Type": "text/plain;charset=utf-8" }, credentials: "omit", signal: stop.signal,
    });
    raw = await res.text();
  } catch (e) {
    throw new SyncError("No connection. Your entries are safe on this phone.");
  } finally {
    clearTimeout(timer);
  }
  let out;
  try { out = JSON.parse(raw); } catch (e) { throw new SyncError("Google did not answer correctly. Try again in a minute."); }
  if (!out.ok) throw new SyncError(out.error === "key" ? "The link was renewed on the computer. Connect this phone again." : "Google script: " + out.error);
  return out;
}

// ------------------------------------------------------------------ the books
export const PSEUDO = ["Fixed Deposit", "Loan", "Opening Balance"];

/** The computer's snapshot with this phone's unsent changes laid on top. */
export function buildModel(snap, ops) {
  const byId = new Map(snap.accounts.map((a) => [a.id, a]));
  const accName = (ref) => (ref && byId.has(ref.id) ? byId.get(ref.id).name : ref ? ref.name : "");
  let n = 0;
  const tx = new Map(), tr = new Map(), pe = new Map();
  for (const r of snap.tx) tx.set(r[0], { kind: "tx", uid: r[0], date: r[1], type: r[2], cat: r[3], amount: r[4], desc: r[5], acc: r[6], into: r[7], n: n++ });
  for (const r of snap.tr) tr.set(r[0], { kind: "tr", uid: r[0], date: r[1], type: "Transfer", cat: "Transfer", acc: r[2], into: r[3], amount: r[4], desc: r[5], n: n++ });
  for (const r of snap.pe) pe.set(r[0], { kind: "pe", uid: r[0], date: r[1], type: r[2], title: r[3], cat: r[4], amount: r[5], desc: r[6], due: r[7] });
  let fresh = -1;
  for (const op of ops) {
    const v = op.v || {}, [table, what] = op.k.split(".");
    const box = { tx, tr, pe }[table];
    if (what === "del") { box.delete(op.uid); continue; }
    if (what === "settle") {
      const p = pe.get(op.uid);
      if (!p) continue;
      pe.delete(op.uid);
      tx.set(v.tx, { kind: "tx", uid: v.tx, date: v.date, type: p.type.includes("Receive") ? "Income" : "Expense", cat: p.cat,
        amount: p.amount, desc: "Settled: " + p.title, acc: accName(v.acc), into: "", n: fresh--, waiting: true });
      continue;
    }
    if (what === "edit" && !box.has(op.uid)) continue;
    const old = box.get(op.uid);
    const row = { kind: table, uid: op.uid, date: v.date, type: v.type, cat: v.cat, amount: v.amount, desc: v.desc || "",
      n: old ? old.n : fresh--, waiting: true };
    if (table === "pe") Object.assign(row, { title: v.title, due: v.due || "", date: old ? old.date : v.date });
    else Object.assign(row, { acc: accName(v.acc), into: v.into ? accName(v.into) : "" });
    if (table === "tr") Object.assign(row, { type: "Transfer", cat: "Transfer" });
    box.set(op.uid, row);
  }
  const bal = new Map(snap.accounts.map((a) => [a.name, 0]));
  const add = (name, amount) => { if (bal.has(name)) bal.set(name, bal.get(name) + amount); };
  for (const r of tx.values()) {
    if (r.type === "Income") add(r.acc, r.amount);
    else { add(r.acc, -r.amount); if (r.type === "Monthly Saving") add(r.into, r.amount); }
  }
  for (const r of tr.values()) { add(r.acc, -r.amount); add(r.into, r.amount); }
  const accounts = snap.accounts.map((a) => ({ ...a, balance: bal.get(a.name) }));
  const sum = (f) => accounts.filter(f).reduce((s, a) => s + a.balance, 0);
  const spendable = sum((a) => a.kind !== "savings"), savings = sum((a) => a.kind === "savings");
  const entries = [...tx.values(), ...tr.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.n - b.n));
  const pending = [...pe.values()].sort((a, b) => ((a.due || "9999") < (b.due || "9999") ? -1 : 1));
  return { accounts, spendable, savings, worth: spendable + savings + snap.total.fd - snap.total.loans, entries, pending };
}

export function monthTotals(model, ym) {
  const t = { Income: 0, Expense: 0, "Monthly Saving": 0 };
  for (const r of model.entries) if (r.kind === "tx" && r.date.startsWith(ym)) t[r.type] += r.amount;
  return t;
}

/** Categories of a type, the ones used most lately first. */
export function rankedCats(snap, model, type) {
  const hits = new Map();
  let seen = 0;
  for (const r of model.entries) {
    if (r.kind !== "tx" || r.type !== type) continue;
    hits.set(r.cat, (hits.get(r.cat) || 0) + 1);
    if (++seen >= 80) break;
  }
  const all = [...new Set([...(snap.cats[type] || []), ...hits.keys()])];
  return all.sort((a, b) => (hits.get(b) || 0) - (hits.get(a) || 0));
}

// ------------------------------------------------------------------ reading a bank message
const BANKS = { hnb: /\bhnb\b|hatton/i, sampath: /sampath/i, lolc: /\blolc\b/i, boc: /\bboc\b|bank of ceylon/i, combank: /combank|commercial bank/i };
const OUT = /debit|deduct|purchas|withdraw|spent|\bpaid\b|payment|charged|\bsent\b|pos txn|transferred to/i;
const IN = /credited|\bcredit\b(?!\s*card)|deposit|received|refund|cash\s?back|revers/i;
const HINTS = [
  [/uber ?eats|pickme ?food|keells|cargills|food ?city|arpico|glomark|spar\b|kfc|pizza|burger|restaurant|cafe|bakery|hotel/i, "Food"],
  [/uber|pickme|\btaxi\b|ceypetco|\bioc\b|fuel|filling|railway|\bbus\b|parking/i, "Travel"],
  [/dialog|slt|mobitel|hutch|airtel|\bceb\b|leco|water board|nwsdb|netflix|spotify|apple\.com|google|youtube/i, "Utilities & Bills"],
  [/daraz|odel|fashion|store|mall|ikman/i, "Shopping"],
];
const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");

function messageDate(text) {
  const ok = (y, m, d) => {
    if (y < 100) y += 2000;
    const t = new Date(y, m - 1, d), day = localDay(t);
    return t.getMonth() === m - 1 && day <= localDay() && Date.now() - t < 120 * 864e5 ? day : null;
  };
  let m = /\b(20\d\d)[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(text);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/.exec(text);
  if (m) return ok(+m[3], +m[2], +m[1]);
  m = /\b(\d{1,2})[- ]?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[-, ]*(\d{4}|\d{2})\b/i.exec(text);
  return m ? ok(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]) : null;
}

/** What a bank message says, as a draft entry, or { error }. Everything is shown to the owner before it is saved. */
export function readMessage(text, snap, model) {
  text = String(text || "").replace(/\s+/g, " ").trim();
  if (!text) return { error: "There is no message to read." };
  if (/\botp\b|one[- ]time|pass ?code|verification code/i.test(text)) return { error: "That is a login code, not a payment." };
  let amount = null;
  for (const m of text.matchAll(/(?:LKR|Rs)\.?\s*:?\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+\.\d{2})\s*(?:LKR|Rs)\b/gi)) {
    if (/(bal(ance)?|available|avl\.?|limit)[^.;]{0,18}$/i.test(text.slice(Math.max(0, m.index - 28), m.index))) continue;
    const n = parseFloat((m[1] || m[2]).replace(/,/g, ""));
    if (n > 0) { amount = n; break; }
  }
  if (amount === null) return { error: "No amount was found in that message." };

  const out = text.search(OUT), inn = text.search(IN);
  const sure = out >= 0 || inn >= 0;
  let type = inn >= 0 && (out < 0 || inn < out) ? "Income" : "Expense";

  // whose account: the last digits first, then the bank's name, then the main account
  const active = snap.accounts.filter((a) => a.active);
  let acc = null;
  for (const m of text.matchAll(/(?:a\/?c|acct?|account|card)[^\dxX*#]{0,14}([\dxX*#-]*\d{3,})/gi)) {
    const tail = m[1].replace(/\D/g, "").slice(-4);
    acc = active.find((a) => a.tail && a.tail.length >= 3 && (a.tail.endsWith(tail) || tail.endsWith(a.tail)));
    if (acc) break;
  }
  if (!acc) {
    const named = Object.entries(BANKS).filter(([, re]) => re.test(text)).map(([k]) => k);
    acc = active.find((a) => named.some((k) => BANKS[k].test(a.bank + " " + a.name)));
  }
  const main = active.find((a) => a.name === snap.main) || active[0];

  let who = "";
  for (const word of ["at", "to", "from", "for", "@", "by"]) {
    const re = new RegExp(`(?:^|\\s)${word}\\s+((?!your\\b|you\\b|the\\b|a\\/?c\\b|acc|card|rs\\b|lkr\\b|\\d)[^.,;:]{3,40}?)(?=\\s+(?:on|at|ref|avl|bal|via|dated|from|for|using|was|has|is|successful|successfully|completed)\\b|\\s+\\d{1,2}[-/:]|\\s*[.,;:]|\\s*$)`, "i");
    const m = re.exec(text);
    if (m) { who = m[1].trim(); break; }
  }
  if (who && who === who.toUpperCase()) who = who.toLowerCase().replace(/(^|[\s&-])([a-z])/g, (_, p, c) => p + c.toUpperCase());

  const cash = active.find((a) => a.kind === "cash");
  const draft = { type, amount, acc: (acc || main).name, into: "", cat: "", desc: who, date: messageDate(text) || localDay(), sure, guessedAcc: !acc };
  if (type === "Expense" && /\batm\b|cash withdrawal/i.test(text) && cash && cash.name !== draft.acc) {
    return { ...draft, type: "Transfer", into: cash.name, desc: "ATM withdrawal" };
  }
  const own = snap.cats[type] || [], first = who.toLowerCase().split(/\s+/)[0];
  const like = first.length >= 4 && model.entries.find((r) => r.kind === "tx" && r.type === type && r.desc.toLowerCase().includes(first));
  const hint = HINTS.find(([re]) => re.test(text));
  if (like) draft.cat = like.cat;
  else if (type === "Expense" && hint && own.includes(hint[1])) draft.cat = hint[1];
  else if (type === "Income" && /interest/i.test(text) && own.includes("Investments / Interest")) draft.cat = "Investments / Interest";
  else if (type === "Income" && /salary/i.test(text) && own.includes("Salary")) draft.cat = "Salary";
  else draft.cat = type === "Income" ? (own.includes("Other Income") ? "Other Income" : own[0]) : (own.includes("Other") ? "Other" : own[0]);
  return draft;
}

/** An entry that looks like the same payment (same day, amount and kind), or undefined. */
export const twin = (model, d) =>
  model.entries.find((r) => r.type === d.type && Math.abs(r.amount - d.amount) < 0.005 && r.date.slice(0, 10) === d.date);
