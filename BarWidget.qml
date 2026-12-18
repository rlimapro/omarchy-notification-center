import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Center.js" as Center

// A notification center for the bar.
//
// Omarchy's notification daemon (part of omarchy-shell) already writes every
// notification that leaves the screen to ~/.local/state/omarchy/notifications/
// history.json: apps, the system, screenshots, recordings, and what Do Not
// Disturb or a fullscreen window kept off the screen. It keeps a day of them.
// This widget watches that file, copies what is new into its own store (kept
// longer, with a read/unread mark per entry) and lists it in a popup.
//
// Left click opens the list (closing it marks everything read), right click
// marks everything read, middle click toggles Do Not Disturb.
BarWidget {
  id: root
  moduleName: "io.github.rlimapro.notification-center"
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  readonly property int retentionDays: Center.retentionDays(setting("retentionDays", Center.DEFAULT_RETENTION_DAYS))
  readonly property bool showCount: setting("showCount", true) !== false
  readonly property bool showPictures: setting("showPictures", true) !== false

  // ------------------------------------------------------------ files
  readonly property string home: Quickshell.env("HOME") || ""
  readonly property string daemonDir: home + "/.local/state/omarchy/notifications"
  readonly property string stateDir: home + "/.local/state/omarchy-notification-center"
  readonly property string storePath: stateDir + "/center.json"
  property bool storeReady: false

  // One store, shared by the widget on every monitor: each instance reads it
  // back whenever any of them writes, so read marks and clears agree.
  property var center: Center.emptyState()
  readonly property int unread: Center.unreadCount(center)
  readonly property int total: center.entries.length
  // Which archived entries the daemon still lets act, refreshed as it changes
  // and while the popup is open.
  readonly property var actionable: Center.liveActions(daemonRows, nowTick)

  // bin/store checks that the archive's directory and file are the user's own
  // and private (700/600, no symlinks or extra hard links) before anything is
  // read, and every write goes back through it. If it refuses, the center
  // stays empty and says why in its tooltip.
  readonly property string storeScript: Qt.resolvedUrl("bin/store").toString().replace(/^file:\/\//, "")
  property bool storeRefused: false

  Process {
    id: prepare
    command: [root.storeScript, "check", root.stateDir]
    stderr: StdioCollector { id: prepareErrors }
    onExited: function(code) {
      root.storeReady = code === 0
      root.storeRefused = code !== 0
      if (code !== 0) console.warn("notification-center:", String(prepareErrors.text).trim())
      else Qt.callLater(root.reload)
    }
  }
  Component.onCompleted: if (home) prepare.running = true

  WatchedFile {
    id: storeFile
    path: root.storeReady ? root.storePath : ""
    onTextChanged: root.reload()
  }

  // Writes are queued: the newest state wins, and one write runs at a time.
  property string pendingText: ""
  property bool writeQueued: false

  Process {
    id: writer
    property string payload: ""
    command: [root.storeScript, "write", root.stateDir]
    stderr: StdioCollector { id: writerErrors }
    onStarted: {
      write(payload)
      payload = ""
      stdinEnabled = false
    }
    onExited: function(code) {
      if (code !== 0) {
        console.warn("notification-center: store write failed:", String(writerErrors.text).trim())
        if (code === 3) { root.storeReady = false; root.storeRefused = true }
      }
      if (root.writeQueued) Qt.callLater(root.flushWrite)
    }
  }

  function flushWrite() {
    if (!writeQueued || writer.running || !storeReady) return
    writeQueued = false
    writer.payload = pendingText
    writer.stdinEnabled = true
    writer.running = true
  }

  WatchedFile {
    id: daemonHistory
    path: root.storeReady ? root.daemonDir + "/history.json" : ""
    onTextChanged: root.ingest()
  }
  // The daemon's rows as they stand, commands included. They stay in memory:
  // a click resolves its command here by id, never from the archive.
  readonly property var daemonRows: Center.parseDaemonHistory(daemonHistory.text, home)

  WatchedFile {
    id: quietFile
    path: root.home ? root.daemonDir + "/quiet.json" : ""
  }
  readonly property bool doNotDisturb: {
    try { return JSON.parse(quietFile.text || "{}").dnd === true } catch (e) { return false }
  }

  property bool loaded: false
  property bool firstRun: false

  function reload() {
    if (!storeReady) return
    var text = storeFile.text
    var parsed = Center.parseStore(text, home)
    firstRun = parsed === null
    center = parsed || Center.emptyState()
    loaded = true
    // A store an older version wrote may hold command vectors: rewrite it
    // with display data only.
    if (parsed && Center.hasLegacyFields(text)) save(center)
    ingest()
    pruneNow()
  }

  function ingest() {
    if (!loaded) return
    // Parsed here rather than read from daemonRows: this runs from the same
    // change signal that binding hangs off, which may not have updated yet.
    var incoming = Center.parseDaemonHistory(daemonHistory.text, home)
    var result = Center.merge(center, incoming, Date.now() / 1000, retentionDays, firstRun)
    if (result.changed || firstRun) save(result.state)
    firstRun = false
  }

  function save(next) {
    center = next
    if (!storeReady) return
    pendingText = Center.serialiseStore(next)
    writeQueued = true
    flushWrite()
  }

  // Retention runs on its own clock, not only when a notification arrives:
  // a timer is armed for when the oldest entry expires (checked at least
  // hourly, so a suspend cannot push it far), and opening the popup prunes too.
  Timer {
    id: pruneTimer
    repeat: false
    onTriggered: root.pruneNow()
  }

  function pruneNow() {
    if (!loaded) return
    var now = Date.now() / 1000
    var next = Center.prune(center, now, retentionDays)
    if (next.entries.length !== center.entries.length) save(next)
    schedulePrune()
  }

  function schedulePrune() {
    var seconds = Center.expiresIn(center, Date.now() / 1000, retentionDays)
    if (seconds < 0) { pruneTimer.stop(); return }
    pruneTimer.interval = Math.max(1000, Math.min(seconds * 1000 + 1000, 3600000))
    pruneTimer.restart()
  }

  onCenterChanged: if (loaded) schedulePrune()
  onRetentionDaysChanged: pruneNow()

  function markAllRead() {
    var next = Center.markAllRead(center)
    if (next !== center) save(next)
  }
  function clearAll() { save(Center.clearAll(center)) }
  function removeEntry(id) { save(Center.remove(center, id)) }

  // index -1 is the notification's click, 0.. its buttons. The command comes
  // from the daemon's current history, only while the daemon still keeps it.
  function runCommand(id, index) {
    var argv = Center.commandFor(daemonRows, id, index, Date.now() / 1000)
    if (argv && argv.length) Util.execArgv(argv)
  }

  // ------------------------------------------------------------ popup
  property bool popupOpen: false
  readonly property bool opened: popupOpen
  function open() {
    nowTick = Date.now() / 1000
    pruneNow()
    // The first time its window maps, the list settles by a pixel, and the
    // panel then reports its own card before reading the last one's: it would
    // morph from itself. So the last card is read here and put back.
    var last = bar ? bar.popoutCardFor(root) : null
    popupOpen = true
    if (last && popup.popoutSwitching && popup.screen && popup.screen.name === last.screen)
      popup.morphFrom = Qt.rect(last.x, last.y, last.width, last.height)
  }
  function close() {
    if (!popupOpen) return
    popupOpen = false
    // Marked once the card has faded out: marking now would empty the unread
    // view, and shrink the card, while it is still on screen.
    if (!popup.visible) markAllRead()
  }
  function toggle() { if (popupOpen) close(); else open() }

  // The bar calls this instead of close() when another panel takes over, and
  // KeyboardPanel reads the flag back off its owner: the card then hands over
  // to the next one rather than just closing.
  property bool popoutSwitchClosing: false
  function closeForPopoutSwitch() {
    popoutSwitchClosing = true
    close()
    Qt.callLater(function() { popoutSwitchClosing = false })
  }

  // "all" or "unread": what the list shows. Kept until the shell restarts.
  property string filter: "all"
  readonly property bool unreadOnly: filter === "unread"
  onFilterChanged: if (popup.loadedContent) popup.loadedContent.scrollToTop()

  function toggleDoNotDisturb() { root.bar.run("omarchy-toggle-notification-silencing") }

  // The line under the title, as the built-in panels have.
  readonly property string statusText: {
    var count = unread > 0 ? strings.tn("status.unread", unread).arg(Commons.I18n.formatNumber(unread)) : ""
    if (doNotDisturb) return strings.t("status.dnd") + (count ? " · " + count : "")
    return count || (total > 0 ? strings.t("status.allRead") : strings.t("empty"))
  }

  // Relative times move on only while somebody is looking.
  property double nowTick: Date.now() / 1000
  Timer {
    interval: 30000
    repeat: true
    running: root.popupOpen
    onTriggered: root.nowTick = Date.now() / 1000
  }

  readonly property var formatLocale: Qt.locale(Commons.I18n.formatLocale)

  function timeText(ts) {
    var a = Center.ago(ts, nowTick)
    var date = new Date(ts * 1000)
    if (!a) return date.toLocaleTimeString(formatLocale, Locale.ShortFormat)
    if (a.unit === "now") return strings.t("time.now")
    return strings.tn("time." + a.unit, a.n).arg(Commons.I18n.formatNumber(a.n))
  }

  function dayTitle(day, ts) {
    if (day === "today") return strings.t("day.today")
    if (day === "yesterday") return strings.t("day.yesterday")
    return new Date(ts * 1000).toLocaleDateString(formatLocale, "dddd, d MMMM")
  }

  // Midnight of the current day. It moves once a day where nowTick moves with
  // every open, so the rows below are kept, not rebuilt, when the list opens.
  readonly property double today: new Date(nowTick * 1000).setHours(0, 0, 0, 0) / 1000

  // The rows the popup draws, newest first, with a header over each new day.
  // Retention is applied as they are built; opening prunes first, which
  // rebuilds them if anything expired since.
  readonly property var rows: {
    const _ = strings.language
    const out = []
    let last = ""
    const shown = Center.visible(center, Date.now() / 1000, retentionDays, unreadOnly)
    for (let i = 0; i < shown.length; i++) {
      const e = shown[i]
      const day = Center.dayKey(e.ts, today)
      out.push({ entry: e, header: day !== last ? dayTitle(day, e.ts) : "" })
      last = day
    }
    return out
  }

  // ------------------------------------------------------------ bar icon
  readonly property string glyph: doNotDisturb ? "󰪑" : unread > 0 ? "󱅫" : "󰂜"

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    // A vertical bar has room for the bell alone; the badge glyph still shows.
    text: root.showCount && root.unread > 0 && !root.vertical
      ? root.glyph + " " + Commons.I18n.formatNumber(Math.min(root.unread, 99)) + (root.unread > 99 ? "+" : "")
      : root.glyph
    active: root.unread > 0
    tooltipText: root.storeRefused ? strings.t("tooltip.storeRefused").arg(root.stateDir) : (root.unread > 0
      ? strings.tn("tooltip.unread", root.unread).arg(Commons.I18n.formatNumber(root.unread))
      : strings.t("tooltip.none"))
      + (root.doNotDisturb ? "\n" + strings.t("tooltip.dnd") : "")
    onPressed: function(mouseButton) {
      if (mouseButton === Qt.RightButton) root.markAllRead()
      else if (mouseButton === Qt.MiddleButton) root.toggleDoNotDisturb()
      else root.toggle()
    }
  }

  // The panel the built-in widgets use: switching to or from a neighbour in the
  // same section of the bar morphs one card into the other.
  KeyboardPanel {
    id: popup
    anchorItem: button
    bar: root.bar
    owner: root
    open: root.popupOpen
    focusTarget: popup.loadedContent
    contentWidth: popup.fittedContentWidth(Style.space(380))
    contentHeight: popup.fittedContentHeight(popup.loadedContentHeight)

    // The panel's window covers the screen, and passes clicks over the bar on to
    // the icon under them. The bar tells a third-party plugin only of its own
    // icons, though, so a click on any other would just close this panel. The
    // bar's strip is left out instead, and the bar takes its own clicks.
    mask: Region {
      readonly property bool upright: popup.barPos === "left" || popup.barPos === "right"
      x: popup.barPos === "left" ? popup.barThickness : 0
      y: popup.barPos === "top" ? popup.barThickness : 0
      width: popup.screenW - (upright ? popup.barThickness : 0)
      height: popup.screenH - (upright ? 0 : popup.barThickness)
    }
    onVisibleChanged: if (!visible && !root.popupOpen) root.markAllRead()

    // Built the first time the panel opens, and kept after that.
    content: PanelKeyCatcher {
      id: keys
      implicitHeight: column.implicitHeight
      anchors.fill: parent

      function scrollToTop() { flick.contentY = 0 }
      onMoveRequested: function(dx, dy) {
        var end = Math.max(0, flick.contentHeight - flick.height)
        flick.contentY = Math.max(0, Math.min(end, flick.contentY + dy * Style.space(60)))
      }
      onCloseRequested: root.close()
      onTabRequested: function(direction) { if (root.bar) root.bar.switchPanelFrom(root, direction) }

      Column {
        id: column
        width: parent.width
        spacing: Style.space(14)

        // The header every built-in panel has: icon, title, status, and a
        // switch. On means notifications come through, off is Do Not Disturb.
        PanelHero {
          width: parent.width
          title: strings.t("title")
          meta: root.statusText
          foreground: Commons.Color.popups.text
          iconOpacity: root.doNotDisturb ? 0.5 : 1

          iconComponent: Component {
            Text {
              textFormat: Text.PlainText
              text: root.glyph
              color: Commons.Color.popups.text
              font.family: Style.font.family
              font.pixelSize: Style.font.display
            }
          }

          trailingControl: Component {
            ToggleSwitch {
              id: dndSwitch
              checked: !root.doNotDisturb
              foreground: Commons.Color.popups.text
              onToggled: root.toggleDoNotDisturb()

              PanelToolTip {
                visible: dndSwitch.containsMouse
                text: root.doNotDisturb ? strings.t("action.dndOff") : strings.t("action.dndOn")
              }
            }
          }
        }

        PanelSeparator { foreground: Commons.Color.popups.text }

        // Which notifications to list, and the two things one does to them all.
        Item {
          width: parent.width
          height: Math.max(filters.implicitHeight, listButtons.implicitHeight)
          visible: root.total > 0

          ButtonGroup {
            id: filters
            anchors.left: parent.left
            anchors.verticalCenter: parent.verticalCenter
            focusable: false
            foreground: Commons.Color.popups.text
            fontSize: Style.font.bodySmall
            value: root.filter
            options: [
              { value: "all", label: strings.t("filter.all") },
              { value: "unread", label: strings.t("filter.unread") }
            ]
            onChanged: function(value) { root.filter = value }
          }

          Row {
            id: listButtons
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            spacing: Style.space(4)

            Button {
              iconText: "󰄭"
              visible: root.unread > 0
              foreground: Commons.Color.popups.text
              tooltipText: strings.t("action.markRead")
              onClicked: root.markAllRead()
            }

            Button {
              iconText: "󰗩"
              foreground: Commons.Color.popups.text
              tooltipText: strings.t("action.clearAll")
              onClicked: root.clearAll()
            }
          }
        }

        Text {
          width: parent.width
          visible: root.rows.length === 0
          topPadding: Style.space(18)
          bottomPadding: Style.space(18)
          horizontalAlignment: Text.AlignHCenter
          textFormat: Text.PlainText
          text: "󰂜\n" + (root.unreadOnly && root.total > 0 ? strings.t("empty.unread") : strings.t("empty"))
          color: Commons.Color.popups.text
          opacity: 0.6
          lineHeight: 1.4
          font.family: Style.font.family
          font.pixelSize: Style.font.body
        }

        Flickable {
          id: flick
          width: parent.width
          visible: root.rows.length > 0
          height: Math.min(list.implicitHeight, Style.space(520))
          contentWidth: width
          contentHeight: list.implicitHeight
          clip: true
          boundsBehavior: Flickable.StopAtBounds
          interactive: contentHeight > height

          WheelScroll { flickable: flick; stepHeight: Style.space(40) }

          Column {
            id: list
            width: flick.width
            spacing: Style.space(2)

            Repeater {
              model: root.rows

              Column {
                id: item
                required property var modelData
                width: list.width
                spacing: Style.space(2)

                PanelSectionHeader {
                  visible: item.modelData.header !== ""
                  width: parent.width
                  topPadding: Style.space(6)
                  bottomPadding: Style.space(4)
                  elide: Text.ElideRight
                  text: item.modelData.header
                  foreground: Commons.Color.popups.text
                  font.capitalization: Font.AllUppercase
                }

                NotificationRow {
                  width: parent.width
                  entry: item.modelData.entry
                  timeText: root.timeText(item.modelData.entry.ts)
                  showPicture: root.showPictures
                  appLibrary: root.bar && root.bar.shell ? root.bar.shell.appLibrary : null
                  clickable: !!(root.actionable[entry.id] && root.actionable[entry.id].click)
                  actionLabels: root.actionable[entry.id] ? root.actionable[entry.id].labels : []
                  onActivated: { root.runCommand(entry.id, -1); root.close() }
                  onActionPressed: function(index) { root.runCommand(entry.id, index); root.close() }
                  onRemoved: root.removeEntry(entry.id)
                }
              }
            }
          }
        }
      }
    }
  }

  ShellIpc {
    target: "io.github.rlimapro.notification-center"

    function open(): void { root.open() }
    function close(): void { root.close() }
    function toggle(): void { root.toggle() }
    function markRead(): void { root.markAllRead() }
    function clear(): void { root.clearAll() }
    function unread(): string { return String(root.unread) }
  }
}
