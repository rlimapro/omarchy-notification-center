# Notification Center for Omarchy

A bell for the Omarchy bar that keeps every notification you missed.

![Notification Center](preview.png)

Omarchy's notification daemon shows toasts and remembers the last day of them, but
there is no place to look back at what arrived. This plugin adds one:

- **Everything that left the screen**: apps (Telegram, browsers, Slack…), Omarchy
  itself, screenshots and screen recordings, calendar alerts, and what Do Not Disturb
  or a fullscreen window held back.
- **Unread marks**: a notification that timed out or never reached the screen is
  unread; one you clicked or dismissed is not. The bell turns into a badge, in the
  theme's alert color, with the count beside it.
- **Popup list** grouped by day, newest first: click a row to do what the toast would
  have done (open the screenshot, join the Meet…), use its buttons, or × to forget it.
- **Clear all**, **mark all as read**, and a **Do Not Disturb** toggle in the header.
- Screenshot thumbnails right in the list.
- Kept for 7 days by default (1–90, in the widget's settings), up to 300 entries.

## Mouse

| Button | Does |
|--------|------|
| Left   | Open / close the list (closing marks everything read) |
| Right  | Mark all as read |
| Middle | Toggle Do Not Disturb |

## IPC

```bash
omarchy-shell io.github.rlimapro.notification-center toggle   # open, close
omarchy-shell io.github.rlimapro.notification-center markRead
omarchy-shell io.github.rlimapro.notification-center clear
omarchy-shell io.github.rlimapro.notification-center unread   # prints the count
```

For a keybinding, e.g. in `~/.config/hypr/bindings.conf`:

```
bindd = SUPER ALT, N, Notification center, exec, omarchy-shell io.github.rlimapro.notification-center toggle
```

## How it works

The daemon writes each notification that closes to
`~/.local/state/omarchy/notifications/history.json` (secrets such as verification codes
are already redacted there). The widget watches that file and copies new entries into
its own store, `~/.local/state/omarchy-notification-center/center.json` (mode 600),
which keeps the read marks and survives the daemon's 24-hour limit. Nothing leaves the
machine and no extra process runs: the widget only reacts to file changes.

A notification shows up in the center once its toast has closed: right away for one
held back by Do Not Disturb, or after its few seconds on screen otherwise.

## Install

Add the plugin from the [Omarchy plugin marketplace](https://plugins.omarchy.org), or with:

```bash
omarchy plugin add https://github.com/rlimapro/omarchy-notification-center.git
omarchy bar put io.github.rlimapro.notification-center --section right
```

There is no setup step and nothing else to install: it uses only what Omarchy ships.

## Remove

```bash
omarchy plugin remove io.github.rlimapro.notification-center
rm -rf ~/.local/state/omarchy-notification-center   # the stored notifications
```

The daemon's own history in `~/.local/state/omarchy/notifications/` is Omarchy's and is
left untouched.

## Tests

```bash
node tests/center.test.js
```

## License

MIT
