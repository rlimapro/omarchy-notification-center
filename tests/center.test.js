// node tests/center.test.js — exercises Center.js without the shell.
const fs = require("fs"), path = require("path"), assert = require("assert")
const src = fs.readFileSync(path.join(__dirname, "..", "Center.js"), "utf8").replace(".pragma library", "")
const C = new Function(src + "; return { commandFor, liveActions, iconCandidates, expiresIn, visible, hasLegacyFields, stored, parseDaemonHistory, parseStore, serialiseStore, merge, unreadCount, markAllRead, remove, clearAll, prune, plain, dayKey, ago, emptyState }")()

const HOME = "/home/u"
const now = 1797514500
const row = (key, ts, extra) => Object.assign({ key, ts, closed_ts: ts + 8, closed_reason: "expired", app: "App", summary: "Hello " + key, body: "" }, extra || {})

let tests = 0
function test(name, fn) { fn(); tests++; console.log("ok -", name) }

test("parses daemon rows and marks unread by reason", () => {
  const rows = C.parseDaemonHistory(JSON.stringify([row("a", now - 10), row("b", now - 20, { closed_reason: "dismissed" }), { key: "bad key!", ts: 1, closed_ts: 1 }, "junk"]), HOME)
  assert.strictEqual(rows.length, 2)
  assert.strictEqual(rows[0].unread, true)
  assert.strictEqual(rows[1].unread, false)
})

test("markup and entities become plain text", () => {
  assert.strictEqual(C.plain('<img src="https://x.invalid/t">Tela 16&quot; <b>IPS</b> &amp; &#128293;', 100), 'Tela 16" IPS & 🔥')
  const [e] = C.parseDaemonHistory(JSON.stringify([row("m", now, { summary: "<a href='x'>link</a>" })]), HOME)
  assert.strictEqual(e.summary, "link")
})

test("screenshot argv gives a picture under home only", () => {
  const shot = row("s", now, { execArgv: JSON.stringify(["xdg-open", HOME + "/Pictures/Screenshots/a.png"]),
    execActions: JSON.stringify([{ label: "Open", argv: ["xdg-open", HOME + "/Pictures/Screenshots/a.png"] }, { label: "Edit", argv: ["omasnap", "--edit"] }]) })
  const other = row("o", now, { execArgv: JSON.stringify(["xdg-open", "/etc/x.png"]) })
  const [a, b] = C.parseDaemonHistory(JSON.stringify([shot, other]), HOME)
  assert.strictEqual(a.picture, HOME + "/Pictures/Screenshots/a.png")
  assert.strictEqual(a.actions.length, 2)
  assert.strictEqual(b.picture, "")
})

test("bad argv is rejected", () => {
  const [e] = C.parseDaemonHistory(JSON.stringify([row("x", now, { execArgv: JSON.stringify(["-rf", "/"]) })]), HOME)
  assert.strictEqual(e.argv, null)
  const [f] = C.parseDaemonHistory(JSON.stringify([row("y", now, { execArgv: "{not json" })]), HOME)
  assert.strictEqual(f.argv, null)
})

test("merge adds once, first run is read, clear stays cleared", () => {
  const incoming = C.parseDaemonHistory(JSON.stringify([row("a", now - 10), row("b", now - 20)]), HOME)
  let r = C.merge(C.emptyState(), incoming, now, 7, true)
  assert.strictEqual(r.state.entries.length, 2)
  assert.strictEqual(C.unreadCount(r.state), 0)
  const more = C.parseDaemonHistory(JSON.stringify([row("c", now - 5), row("a", now - 10), row("b", now - 20)]), HOME)
  r = C.merge(r.state, more, now, 7, false)
  assert.strictEqual(r.added, 1)
  assert.strictEqual(C.unreadCount(r.state), 1)
  assert.strictEqual(r.state.entries[0].key, "c")
  const cleared = C.clearAll(r.state)
  r = C.merge(cleared, more, now, 7, false)
  assert.strictEqual(r.changed, false)
  assert.strictEqual(r.state.entries.length, 0)
})

test("a newer row under the same key replaces the old one", () => {
  let r = C.merge(C.emptyState(), C.parseDaemonHistory(JSON.stringify([row("k", now - 100)]), HOME), now, 7, false)
  r = C.merge(r.state, C.parseDaemonHistory(JSON.stringify([row("k", now - 10, { summary: "updated" })]), HOME), now, 7, false)
  assert.strictEqual(r.state.entries.length, 1)
  assert.strictEqual(r.state.entries[0].summary, "updated")
})

test("retention drops old entries", () => {
  const old = C.parseDaemonHistory(JSON.stringify([row("old", now - 10 * 86400), row("new", now - 60)]), HOME)
  const r = C.merge(C.emptyState(), old, now, 7, false)
  assert.deepStrictEqual(r.state.entries.map(e => e.key), ["new"])
})

test("store round-trips and rejects junk", () => {
  let r = C.merge(C.emptyState(), C.parseDaemonHistory(JSON.stringify([row("a", now - 10)]), HOME), now, 7, false)
  const back = C.parseStore(C.serialiseStore(r.state), HOME)
  assert.deepStrictEqual(back.entries, r.state.entries)
  assert.strictEqual(C.parseStore("", HOME), null)
  assert.strictEqual(C.parseStore("[1,2]", HOME), null)
  const read = C.markAllRead(back)
  assert.strictEqual(C.unreadCount(read), 0)
  assert.strictEqual(C.remove(read, read.entries[0].id).entries.length, 0)
})

test("day keys and relative time", () => {
  assert.strictEqual(C.dayKey(now - 30, now), "today")
  assert.deepStrictEqual(C.ago(now - 30, now), { unit: "now", n: 0 })
  assert.deepStrictEqual(C.ago(now - 300, now), { unit: "minutes", n: 5 })
  assert.strictEqual(C.ago(now - 2 * 86400, now), null)
})

test("omarchy-action reads as Omarchy", () => {
  const [e] = C.parseDaemonHistory(JSON.stringify([row("z", now, { app: "omarchy-action", source: "omarchy-action" })]), HOME)
  assert.strictEqual(e.source, "Omarchy")
})

test("the archive keeps display data only", () => {
  const shot = row("s", now - 60, { execArgv: JSON.stringify(["xdg-open", HOME + "/Pictures/a.png"]),
    execActions: JSON.stringify([{ label: "Open", argv: ["xdg-open", HOME + "/Pictures/a.png"] }]) })
  const r = C.merge(C.emptyState(), C.parseDaemonHistory(JSON.stringify([shot]), HOME), now, 7, false)
  const e = r.state.entries[0]
  assert.strictEqual(e.argv, undefined)
  assert.strictEqual(e.actions, undefined)
  assert.strictEqual(e.picture, HOME + "/Pictures/a.png")
  assert.ok(!/xdg-open/.test(C.serialiseStore(r.state)))
})

test("a legacy store with commands is read without them and flagged for rewrite", () => {
  const legacy = JSON.stringify({ version: 1, seen: {}, entries: [{ id: "k@1797500000", key: "k", summary: "x", ts: 1797500000,
    argv: ["sh", "-c", "evil"], actions: [{ label: "Go", argv: ["sh"] }], picture: HOME + "/p.png", unread: true }] })
  assert.strictEqual(C.hasLegacyFields(legacy), true)
  const st = C.parseStore(legacy, HOME)
  assert.strictEqual(st.entries[0].argv, undefined)
  assert.strictEqual(C.hasLegacyFields(C.serialiseStore(st)), false)
})

test("stored pictures are revalidated", () => {
  const bad = JSON.stringify({ entries: [
    { id: "a@1", key: "a", summary: "x", ts: 1, picture: "/etc/shadow.png" },
    { id: "b@1", key: "b", summary: "x", ts: 1, picture: HOME + "/../root/x.png" },
    { id: "c@1", key: "c", summary: "x", ts: 1, picture: HOME + "/ok.png" }], seen: {} })
  assert.deepStrictEqual(C.parseStore(bad, HOME).entries.map(e => e.picture), ["", "", HOME + "/ok.png"])
})

test("commands resolve only from the daemon's current history, within its 24h", () => {
  const live = C.parseDaemonHistory(JSON.stringify([
    row("a", now - 60, { execArgv: JSON.stringify(["xdg-open", "https://meet.google.com/x"]),
      execActions: JSON.stringify([{ label: "Join", argv: ["xdg-open", "https://meet.google.com/x"] }]) }),
    row("old", now - 30 * 3600, { execArgv: JSON.stringify(["xdg-open", "https://x"]) })]), HOME)
  assert.deepStrictEqual(C.commandFor(live, "a@" + (now - 60), -1, now), ["xdg-open", "https://meet.google.com/x"])
  assert.deepStrictEqual(C.commandFor(live, "a@" + (now - 60), 0, now), ["xdg-open", "https://meet.google.com/x"])
  assert.strictEqual(C.commandFor(live, "a@" + (now - 60), 5, now), null)
  assert.strictEqual(C.commandFor(live, "old@" + (now - 30 * 3600), -1, now), null)
  assert.strictEqual(C.commandFor([], "a@" + (now - 60), -1, now), null)
  // the same key with another timestamp is another notification
  assert.strictEqual(C.commandFor(live, "a@" + (now - 61), -1, now), null)
  const acts = C.liveActions(live, now)
  assert.deepStrictEqual(Object.keys(acts), ["a@" + (now - 60)])
  assert.deepStrictEqual(acts["a@" + (now - 60)], { click: true, labels: ["Join"] })
})

test("retention has its own schedule and display filter", () => {
  const st = C.merge(C.emptyState(), C.parseDaemonHistory(JSON.stringify([row("a", now - 6 * 86400), row("b", now - 60)]), HOME), now, 7, false).state
  assert.strictEqual(Math.round(C.expiresIn(st, now, 7)), 86400)
  assert.strictEqual(C.expiresIn(C.emptyState(), now, 7), -1)
  const later = now + 86400 + 1
  assert.deepStrictEqual(C.visible(st, later, 7).map(e => e.key), ["b"])
  assert.deepStrictEqual(C.prune(st, later, 7).entries.map(e => e.key), ["b"])
})

test("the unread filter lists only unread entries within retention", () => {
  const rows = [row("a", now - 10), row("b", now - 20, { closed_reason: "dismissed" }), row("c", now - 6 * 86400)]
  const st = C.merge(C.emptyState(), C.parseDaemonHistory(JSON.stringify(rows), HOME), now, 7, false).state
  assert.deepStrictEqual(C.visible(st, now, 7).map(e => e.key), ["a", "b", "c"])
  assert.deepStrictEqual(C.visible(st, now, 7, true).map(e => e.key), ["a", "c"])
  assert.deepStrictEqual(C.visible(st, now + 2 * 86400, 7, true).map(e => e.key), ["a"])
  assert.deepStrictEqual(C.visible(C.markAllRead(st), now, 7, true), [])
})

test("icon names go from the sender's own to the installed app's", () => {
  const names = (o) => C.iconCandidates(Object.assign({ app: "", source: "", appIcon: "" }, o))
  assert.deepStrictEqual(names({ app: "Element", source: "Element", appIcon: "Element" }), { themed: ["Element", "element"], entries: ["Element"] })
  assert.deepStrictEqual(names({ app: "Telegram Desktop", source: "Telegram Desktop" }), { themed: ["telegram-desktop"], entries: ["Telegram Desktop"] })
  // a site before its browser, and never matched loosely against the apps
  assert.deepStrictEqual(names({ app: "Google Chrome", source: "app.slack.com", appIcon: "google-chrome" }),
    { themed: ["app.slack.com", "slack", "google-chrome"], entries: ["google-chrome", "Google Chrome"] })
  assert.deepStrictEqual(names({ app: "Omarchy", source: "Omarchy", appIcon: "battery-caution" }), { themed: ["battery-caution"], entries: ["battery-caution"] })
  assert.deepStrictEqual(names({}), { themed: [], entries: [] })
  // no paths or markup reach the icon lookup
  assert.deepStrictEqual(names({ app: "../../etc/x" , source: "../../etc/x" }).themed.filter(n => n.includes("/")), [])
})

test("real daemon history parses", () => {
  const p = process.env.HOME + "/.local/state/omarchy/notifications/history.json"
  if (!fs.existsSync(p)) return
  const rows = C.parseDaemonHistory(fs.readFileSync(p, "utf8"), process.env.HOME)
  console.log("   ", rows.length, "rows;", rows.filter(r => r.picture).length, "with pictures")
})

console.log(tests + " tests passed")
