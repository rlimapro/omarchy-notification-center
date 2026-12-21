// Pure functions behind the notification center: read the Omarchy daemon's
// history.json, fold what is new into the center's own store, and write that
// store back. No QML here, so it can be tested with node (see tests/).
.pragma library

// The daemon keeps closed notifications in history.json for 24 hours (at most
// 100). The center copies them out as they land and keeps them longer.
var MAX_ENTRIES = 300
var DEFAULT_RETENTION_DAYS = 7
var MAX_RETENTION_DAYS = 90
// An id is remembered after its entry is cleared, so a re-read of the daemon's
// file cannot bring it back. The daemon forgets after 24h; two days is ample.
var SEEN_HOURS = 48
var MAX_FILE_CHARS = 4 * 1024 * 1024
// The daemon's own retention (Store.js RETENTION_HOURS). A notification's
// command is only ever taken from the daemon's current history, and only while
// the daemon would still keep that row; the center's archive never holds one.
var DAEMON_RETENTION_HOURS = 24
// What an archived entry holds: display data only.
var STORED = ["id", "key", "app", "source", "appIcon", "glyph", "summary", "body", "urgency", "ts", "picture", "unread"]

var MAX_APP = 80
var MAX_SUMMARY = 300
var MAX_BODY = 1200
var MAX_ARGS = 32
var MAX_ARG = 4096
var MAX_ACTIONS = 4
var MAX_LABEL = 40

// A notification the user dismissed, clicked, or whose sender withdrew it (a
// chat app does once the message is read there) was seen. One that timed out,
// or never reached the screen (Do Not Disturb, a fullscreen window), was not.
var READ_REASONS = { dismissed: true, activated: true, closed: true }

var KEY = /^[A-Za-z0-9_-]{1,120}$/
var ICON_NAME = /^[a-zA-Z0-9_.-]{1,256}$/
var PICTURE = /\.(png|jpe?g|webp|gif|bmp)$/i

function str(value, max) {
  if (typeof value !== "string") return ""
  return value.length > max ? value.slice(0, max) : value
}

function num(value) {
  return typeof value === "number" && isFinite(value) ? value : 0
}

// Bodies may carry the small markup subset notifications allow (<b>, <a>,
// entities). The center draws plain text, so tags go and entities decode.
function plain(text, max) {
  var s = String(text || "")
  s = s.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")
  s = s.replace(/&#(\d{1,7});/g, function(m, n) { return codePoint(parseInt(n, 10)) })
       .replace(/&#x([0-9a-f]{1,6});/gi, function(m, n) { return codePoint(parseInt(n, 16)) })
       .replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&#39;/g, "'")
       .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")
  // Bidi controls and other invisible formatting would only confuse the layout.
  s = s.replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
  s = s.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()
  return s.length > max ? s.slice(0, max - 1) + "…" : s
}

function codePoint(n) {
  if (!(n > 0 && n <= 0x10FFFF) || (n >= 0xD800 && n <= 0xDFFF)) return ""
  return String.fromCodePoint(n)
}

// A command vector as the daemon stored it (a JSON string). It only ever runs
// as argv, never through a shell, but is still held to a sane shape.
function argvFrom(value) {
  var list = value
  if (typeof value === "string") {
    if (!value || value.length > MAX_ARGS * MAX_ARG) return null
    try { list = JSON.parse(value) } catch (e) { return null }
  }
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_ARGS) return null
  for (var i = 0; i < list.length; i++) {
    if (typeof list[i] !== "string" || list[i].length > MAX_ARG || list[i].indexOf("\u0000") >= 0) return null
  }
  if (!list[0] || list[0].charAt(0) === "-") return null
  return list.slice()
}

function actionsFrom(value) {
  var list = value
  if (typeof value === "string") {
    if (!value) return []
    try { list = JSON.parse(value) } catch (e) { return [] }
  }
  if (!Array.isArray(list)) return []
  var out = []
  for (var i = 0; i < list.length && out.length < MAX_ACTIONS; i++) {
    var a = list[i]
    if (!a || typeof a !== "object") continue
    var label = plain(a.label, MAX_LABEL)
    var argv = argvFrom(a.argv)
    if (label && argv) out.push({ label: label, argv: argv })
  }
  return out
}

// The names an entry's icon may go by, best first, as the shell's own toasts
// look them up: `themed` in the icon theme, `entries` among the installed apps.
// Element sends "Element", but its icon is io.element.Element, which only its
// desktop entry tells. A browser notification shows its site, by exact icon
// name only, before the browser. Omarchy's own notices name no app.
function iconSlug(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "")
}

function siteNames(source) {
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(source)) return []
  var host = source.toLowerCase()
  var labels = host.split(".").filter(function(l) { return ["www", "app", "web", "my", "m"].indexOf(l) < 0 })
  return [host].concat(labels.length >= 2 ? [labels[labels.length - 2]] : [], labels.slice(0, 1))
}

function iconCandidates(entry) {
  var appIcon = entry.appIcon || "", source = entry.source || "", app = entry.app || ""
  if (app === "Omarchy" || app === "notify-send") app = source = ""
  var site = source !== app ? siteNames(source) : []
  var themed = site.length ? site.slice() : [appIcon]
  var own = [appIcon, source, app]
  own.forEach(function(name) { themed.push(name, iconSlug(name)) })
  function unique(names) { return names.filter(function(n, i) { return n && names.indexOf(n) === i }) }
  return {
    themed: unique(themed.filter(function(n) { return ICON_NAME.test(n) && n.charAt(0) !== "." })),
    entries: unique(site.length ? [appIcon, app] : own)
  }
}

// A screenshot notification opens the file it saved; that file is the
// thumbnail. Only a picture under the user's home counts.
function validPicture(p, home) {
  return typeof p === "string" && !!home && p.length <= MAX_ARG && p.indexOf(home + "/") === 0 && PICTURE.test(p)
    && !/\/\.\.?(\/|$)/.test(p) && !/[\u0000-\u001F\u007F]/.test(p)
}

function pictureFrom(argvs, home) {
  for (var i = 0; i < argvs.length; i++) {
    var argv = argvs[i]
    if (!argv) continue
    for (var j = 1; j < argv.length; j++) if (validPicture(argv[j], home)) return argv[j]
  }
  return ""
}

// One row of the daemon's history.json, made into a center entry, or null.
function fromDaemon(row, home) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null
  if (typeof row.key !== "string" || !KEY.test(row.key)) return null
  var ts = num(row.ts), closed = num(row.closed_ts)
  if (ts <= 0 || closed <= 0) return null
  var summary = plain(row.summary, MAX_SUMMARY)
  var body = plain(row.body || row.rawBody, MAX_BODY)
  if (!summary && !body) return null
  var argv = argvFrom(row.execArgv)
  var actions = actionsFrom(row.execActions)
  var reason = typeof row.closed_reason === "string" && /^[a-z]{1,32}$/.test(row.closed_reason) ? row.closed_reason : ""
  var appIcon = str(row.appIcon, 256)
  // omarchy-notification-send's default sender name means "Omarchy itself".
  var app = plain(row.app, MAX_APP), source = plain(row.source, MAX_APP)
  if (app === "omarchy-action") app = "Omarchy"
  if (source === "omarchy-action") source = "Omarchy"
  return {
    id: row.key + "@" + ts,
    key: row.key,
    app: app,
    source: source,
    appIcon: ICON_NAME.test(appIcon) ? appIcon : "",
    glyph: str(row.glyph, 8),
    summary: summary,
    body: body,
    urgency: row.urgency === 2 ? 2 : row.urgency === 0 ? 0 : 1,
    ts: ts,
    closedTs: closed,
    // In memory only, for commandFor(); stored() leaves them out.
    argv: argv,
    actions: actions,
    picture: pictureFrom([argv].concat(actions.map(function(a) { return a.argv })), home),
    unread: !READ_REASONS[reason]
  }
}

function parseDaemonHistory(text, home) {
  var raw = String(text || "")
  if (!raw.trim() || raw.length > MAX_FILE_CHARS) return []
  var list
  try { list = JSON.parse(raw) } catch (e) { return [] }
  if (!Array.isArray(list)) return []
  var out = []
  for (var i = 0; i < list.length && i < 500; i++) {
    var entry = fromDaemon(list[i], home)
    if (entry) out.push(entry)
  }
  return out
}

function emptyState() {
  return { entries: [], seen: {} }
}

// Entry ids are "<key>@<ts>", the shape fromDaemon makes.
function validEntry(e, home) {
  if (!e || typeof e !== "object" || typeof e.id !== "string" || e.id.length > 160) return null
  if (typeof e.key !== "string" || !KEY.test(e.key)) return null
  var ts = num(e.ts)
  if (ts <= 0) return null
  var appIcon = str(e.appIcon, 256)
  // Anything else an older version stored (command vectors included) is dropped.
  return {
    id: e.id, key: e.key,
    app: plain(e.app, MAX_APP), source: plain(e.source, MAX_APP),
    appIcon: ICON_NAME.test(appIcon) ? appIcon : "",
    glyph: str(e.glyph, 8),
    summary: plain(e.summary, MAX_SUMMARY), body: plain(e.body, MAX_BODY),
    urgency: e.urgency === 2 ? 2 : e.urgency === 0 ? 0 : 1,
    ts: ts,
    picture: validPicture(e.picture, home) ? e.picture : "",
    unread: e.unread === true
  }
}

// The center's own store, read defensively; null when there is none yet.
function parseStore(text, home) {
  var raw = String(text || "")
  if (!raw.trim() || raw.length > MAX_FILE_CHARS) return null
  var value
  try { value = JSON.parse(raw) } catch (e) { return null }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  var state = emptyState()
  var entries = Array.isArray(value.entries) ? value.entries : []
  var ids = {}
  for (var i = 0; i < entries.length && state.entries.length < MAX_ENTRIES; i++) {
    var e = validEntry(entries[i], home)
    if (e && !ids[e.id]) { ids[e.id] = true; state.entries.push(e) }
  }
  var seen = value.seen && typeof value.seen === "object" && !Array.isArray(value.seen) ? value.seen : {}
  var n = 0
  for (var id in seen) {
    if (n++ > 2000) break
    if (typeof id === "string" && id.length <= 160 && num(seen[id]) > 0) state.seen[id] = num(seen[id])
  }
  return state
}

// Whether a stored file carries fields this version no longer keeps.
function hasLegacyFields(text) {
  var value
  try { value = JSON.parse(String(text || "")) } catch (e) { return false }
  if (!value || !Array.isArray(value.entries)) return false
  return value.entries.some(function(e) {
    if (!e || typeof e !== "object") return false
    for (var k in e) if (STORED.indexOf(k) < 0) return true
    return false
  })
}

function serialiseStore(state) {
  return JSON.stringify({ version: 1, entries: state.entries, seen: state.seen }) + "\n"
}

function retentionDays(value) {
  var n = Math.round(Number(value))
  if (!isFinite(n) || n < 1) return DEFAULT_RETENTION_DAYS
  return Math.min(n, MAX_RETENTION_DAYS)
}

// Drop what is past retention, keep the newest MAX_ENTRIES, and forget seen
// ids the daemon has long since forgotten too.
function prune(state, now, days) {
  var cutoff = now - retentionDays(days) * 86400
  var entries = state.entries.filter(function(e) { return e.ts > cutoff })
  entries.sort(function(a, b) { return b.ts - a.ts })
  if (entries.length > MAX_ENTRIES) entries = entries.slice(0, MAX_ENTRIES)
  var seenCutoff = now - SEEN_HOURS * 3600
  var seen = {}
  for (var id in state.seen) if (state.seen[id] > seenCutoff) seen[id] = state.seen[id]
  return { entries: entries, seen: seen }
}

// The display fields of an entry, the only thing the archive keeps.
function stored(entry) {
  var out = {}
  for (var i = 0; i < STORED.length; i++) out[STORED[i]] = entry[STORED[i]]
  return out
}

// What a click on an archived entry may run: resolved by the daemon's own id
// (key@ts) against the daemon's current history, and only while the daemon
// would still keep that row. index -1 is the notification's own click, 0.. its
// buttons. null when the daemon no longer knows it.
function commandFor(daemonRows, id, index, now) {
  var cutoff = now - DAEMON_RETENTION_HOURS * 3600
  for (var i = 0; i < daemonRows.length; i++) {
    var row = daemonRows[i]
    if (row.id !== id) continue
    if (!(row.closedTs > cutoff)) return null
    if (index < 0) return row.argv || null
    return row.actions[index] ? row.actions[index].argv : null
  }
  return null
}

// What each archived entry can still do, by id: its click and its button labels.
function liveActions(daemonRows, now) {
  var cutoff = now - DAEMON_RETENTION_HOURS * 3600, out = {}
  for (var i = 0; i < daemonRows.length; i++) {
    var row = daemonRows[i]
    if (!(row.closedTs > cutoff)) continue
    if (!row.argv && row.actions.length === 0) continue
    out[row.id] = { click: !!row.argv, labels: row.actions.map(function(a) { return a.label }) }
  }
  return out
}

// Seconds until the oldest entry passes retention; -1 with nothing stored.
function expiresIn(state, now, days) {
  if (state.entries.length === 0) return -1
  var oldest = state.entries[0].ts
  for (var i = 1; i < state.entries.length; i++) oldest = Math.min(oldest, state.entries[i].ts)
  return Math.max(0, oldest + retentionDays(days) * 86400 - now)
}

// Entries still within retention, for display between prunes; with unreadOnly,
// just those not read yet.
function visible(state, now, days, unreadOnly) {
  var cutoff = now - retentionDays(days) * 86400
  return state.entries.filter(function(e) { return e.ts > cutoff && (!unreadOnly || e.unread) })
}

// Fold daemon rows into the state. A row already seen (even if cleared since)
// is skipped. A newer row under the same key is an update of that notification
// (a download's progress, a chat's "3 new messages") and replaces the old one.
// asRead marks what comes in as read: the first import, so installing the
// plugin does not light the bell for a day of old notifications.
// Returns { state, changed, added }.
function merge(state, incoming, now, days, asRead) {
  var entries = state.entries.slice()
  var seen = {}
  for (var s in state.seen) seen[s] = state.seen[s]
  var changed = false, added = 0
  for (var i = 0; i < incoming.length; i++) {
    var row = incoming[i]
    if (seen[row.id]) continue
    seen[row.id] = now
    changed = true
    var entry = stored(row)
    if (asRead) entry.unread = false
    var at = -1
    for (var j = 0; j < entries.length; j++) if (entries[j].key === entry.key) { at = j; break }
    if (at >= 0) {
      if (entries[at].ts > entry.ts) continue
      entries.splice(at, 1)
    }
    entries.push(entry)
    if (entry.unread) added++
  }
  var next = prune({ entries: entries, seen: seen }, now, days)
  if (next.entries.length !== state.entries.length) changed = true
  return { state: next, changed: changed, added: added }
}

function unreadCount(state) {
  var n = 0
  for (var i = 0; i < state.entries.length; i++) if (state.entries[i].unread) n++
  return n
}

function markAllRead(state) {
  var changed = false
  var entries = state.entries.map(function(e) {
    if (!e.unread) return e
    changed = true
    var copy = {}
    for (var k in e) copy[k] = e[k]
    copy.unread = false
    return copy
  })
  return changed ? { entries: entries, seen: state.seen } : state
}

function remove(state, id) {
  return { entries: state.entries.filter(function(e) { return e.id !== id }), seen: state.seen }
}

// Cleared entries stay in `seen`, so the daemon's copy cannot bring them back.
function clearAll(state) {
  return { entries: [], seen: state.seen }
}

// The day an entry falls on, for section headers: "today", "yesterday", or a
// yyyy-mm-dd string, in local time.
function dayKey(ts, now) {
  var d = new Date(ts * 1000), n = new Date(now * 1000)
  var start = new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() / 1000
  if (ts >= start) return "today"
  if (ts >= start - 86400) return "yesterday"
  function pad(x) { return x < 10 ? "0" + x : String(x) }
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate())
}

// "now", minutes, or hours since ts, for the row's corner; null past a day.
function ago(ts, now) {
  var s = Math.max(0, now - ts)
  if (s < 60) return { unit: "now", n: 0 }
  if (s < 3600) return { unit: "minutes", n: Math.floor(s / 60) }
  if (s < 86400) return { unit: "hours", n: Math.floor(s / 3600) }
  return null
}
