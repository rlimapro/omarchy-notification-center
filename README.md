# Notification Center for Omarchy

A bell for the Omarchy bar that keeps every notification you missed.

![Notification Center](preview.png)

Omarchy's notification daemon shows toasts and remembers the last day of them, but
there is no place to look back at what arrived. This plugin adds one:

- **Everything that left the screen**: apps (Telegram, browsers, Slack…), Omarchy
  itself, screenshots and screen recordings, calendar alerts, and what Do Not Disturb
  or a fullscreen window held back.
- **Unread marks**: a notification that timed out or never reached the screen is
  unread; one you clicked or dismissed is not. Its card is tinted with the theme's
  accent and carries a dot, and the bell turns into a badge, in the theme's alert color,
  with the count beside it.
- **The app's own icon**, looked up as Omarchy's toasts do: by the name the app sent,
  then by its launcher entry, else the app's initial.
- **Popup list** grouped by day, newest first: click a row to do what the toast would
  have done (open the screenshot, join the Meet…) or use its buttons, for a day, while
  Omarchy still knows the notification; × forgets it.
- **The built-in panels' header**: icon, title, a status line, and a switch that turns
  notifications off (Do Not Disturb) and on.
- **Filter**: all notifications or just the unread ones, beside **mark all as read** and
  **clear all**.
- Screenshot thumbnails right in the list.
- Kept for 7 days by default (1–90, in the widget's settings), up to 300 entries.

## Mouse

| Button | Does |
|--------|------|
| Left   | Open / close the list (closing marks everything read) |
| Right  | Mark all as read |
| Middle | Toggle Do Not Disturb |

## Keyboard

With the list open: Up / Down (or k / j) scroll it, Tab and Shift+Tab move to the
neighbouring panel, Escape closes it.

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
are already redacted there). The widget only reads that file, and copies the display
part of new entries (app, icon, text, time, screenshot path, read mark) into its own
archive, `~/.local/state/omarchy-notification-center/center.json`, which outlives the
daemon's 24-hour limit. Nothing leaves the machine.

- **Actions are never archived.** A row's click and buttons are looked up, by the
  daemon's own id for that notification, in the daemon's current history, and only
  while the daemon would still keep it (24 hours). Older entries show no buttons.
- **Retention runs on its own schedule**: a timer is armed for when the oldest entry
  expires (checked at least hourly) and opening the list prunes too, so nothing
  outlives the setting on screen or on disk.
- **The archive stays private.** `bin/store` checks the directory and file before
  anything is read (owned by you, a real directory and regular file, no symlinks or
  extra hard links, mode 700 and 600) and refuses to go on otherwise; the bell's tooltip
  then says so. Every write goes through it: a temporary file in the private directory,
  renamed over the archive.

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
