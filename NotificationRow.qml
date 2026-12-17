import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui

// One notification in the center: its app's icon, where and when it came from,
// what it said, the screenshot it announced, and its buttons. Clicking the row
// does what clicking the toast would have; the × forgets it.
Item {
  id: row

  required property var entry
  required property string timeText
  property bool showPicture: true
  property color foreground: Commons.Color.popups.text
  property string fontFamily: Style.font.family
  // The shell's app library, for icons Qt's themed lookup misses (user icon
  // sets, icons under ~/.local/share/icons). May be null.
  property var appLibrary: null

  signal activated()
  signal actionPressed(int index)
  signal removed()

  // What the daemon still lets this entry do; the archive itself holds no commands.
  property bool clickable: false
  property var actionLabels: []
  readonly property bool hot: hover.hovered
  readonly property string iconSource: {
    if (!entry.appIcon) return ""
    var path = Quickshell.iconPath(entry.appIcon, true)
    if (path) return String(path)
    return appLibrary ? String(appLibrary.iconSource(entry.appIcon) || "") : ""
  }

  implicitHeight: content.implicitHeight + Style.space(8) * 2

  Rectangle {
    anchors.fill: parent
    radius: Style.spacing.labelGap
    color: row.hot && row.clickable ? Style.hoverFillFor(row.foreground, Commons.Color.accent)
         : row.entry.unread ? Style.normalFillFor(row.foreground, Commons.Color.accent)
         : "transparent"
  }

  // The unread mark: a short accent rule on the leading edge.
  Rectangle {
    visible: row.entry.unread
    x: LayoutMirroring.enabled ? parent.width - width : 0
    anchors.verticalCenter: parent.verticalCenter
    width: Style.space(3)
    height: parent.height - Style.space(12)
    radius: width / 2
    color: row.entry.urgency === 2 ? Commons.Color.urgent : Commons.Color.accent
  }

  HoverHandler { id: hover }

  MouseArea {
    anchors.fill: parent
    enabled: row.clickable
    cursorShape: row.clickable ? Qt.PointingHandCursor : Qt.ArrowCursor
    onClicked: row.activated()
  }

  Row {
    id: content
    x: Style.space(10)
    y: Style.space(8)
    width: parent.width - Style.space(10) - Style.space(6)
    spacing: Style.space(10)

    // App icon, else the glyph the sender chose, else a bell.
    Item {
      id: iconBox
      width: Style.space(28)
      height: Style.space(28)

      Image {
        id: appImage
        anchors.fill: parent
        source: row.iconSource
        sourceSize.width: Style.space(28) * 2
        sourceSize.height: Style.space(28) * 2
        fillMode: Image.PreserveAspectFit
        asynchronous: true
        smooth: true
        visible: status === Image.Ready
      }

      Text {
        anchors.centerIn: parent
        visible: appImage.status !== Image.Ready
        textFormat: Text.PlainText
        text: row.entry.glyph || "󰂚"
        color: row.entry.urgency === 2 ? Commons.Color.urgent : row.foreground
        font.family: row.fontFamily
        font.pixelSize: Style.font.iconLarge
      }
    }

    Column {
      width: content.width - iconBox.width - content.spacing
      spacing: Style.space(3)

      Item {
        width: parent.width
        height: Math.max(meta.implicitHeight, closeButton.height)

        Text {
          id: meta
          anchors.left: parent.left
          anchors.right: closeButton.left
          anchors.rightMargin: Style.space(6)
          anchors.verticalCenter: parent.verticalCenter
          textFormat: Text.PlainText
          elide: Text.ElideRight
          text: (row.entry.source || row.entry.app || "") + (row.timeText ? "  ·  " + row.timeText : "")
          color: row.foreground
          opacity: 0.65
          font.family: row.fontFamily
          font.pixelSize: Style.font.caption
        }

        Button {
          id: closeButton
          anchors.right: parent.right
          anchors.verticalCenter: parent.verticalCenter
          iconText: "󰅖"
          iconSize: Style.font.bodySmall
          horizontalPadding: Style.space(4)
          verticalPadding: Style.space(1)
          foreground: row.foreground
          opacity: row.hot ? 1 : 0
          enabled: row.hot
          Behavior on opacity { NumberAnimation { duration: Style.duration(120); easing.type: Easing.OutCubic } }
          onClicked: row.removed()
        }
      }

      Text {
        width: parent.width
        visible: text !== ""
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        maximumLineCount: 2
        elide: Text.ElideRight
        text: row.entry.summary
        color: row.foreground
        font.family: row.fontFamily
        font.pixelSize: Style.font.body
        font.bold: true
      }

      Text {
        width: parent.width
        visible: text !== ""
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        maximumLineCount: 3
        elide: Text.ElideRight
        text: row.entry.body
        color: row.foreground
        opacity: 0.85
        font.family: row.fontFamily
        font.pixelSize: Style.font.bodySmall
      }

      // The screenshot itself, decoded at the size drawn and only while shown.
      Item {
        width: parent.width
        height: visible ? Style.space(96) : 0
        // A file deleted since collapses the space it would take.
        visible: row.showPicture && row.entry.picture !== "" && picture.status !== Image.Error

        SizedImage {
          id: picture
          anchors.fill: parent
          anchors.topMargin: Style.space(4)
          horizontalAlignment: Image.AlignLeft
          cache: false
          url: row.showPicture && row.entry.picture ? "file://" + row.entry.picture : ""
        }
      }

      Flow {
        width: parent.width
        visible: row.actionLabels.length > 0
        spacing: Style.space(6)
        topPadding: Style.space(4)

        Repeater {
          model: row.actionLabels

          Button {
            required property var modelData
            required property int index
            text: modelData
            fontSize: Style.font.bodySmall
            bordered: true
            foreground: row.foreground
            verticalPadding: Style.space(3)
            onClicked: row.actionPressed(index)
          }
        }
      }
    }
  }
}
