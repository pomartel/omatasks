import "i18n/Fr.js" as Fr
import QtQuick
import qs.Commons
import qs.Ui
import "ui" as Tasks
import "ui/BarModel.js" as Bar

Panel {
    id: root
    moduleName: "pomartel.omatasks"
    ipcTarget: ""
    readonly property var service: bar && bar.shell ? bar.shell.serviceFor(moduleName) : null
    implicitWidth: button.implicitWidth
    implicitHeight: button.implicitHeight
    onServiceChanged: if (service) service.registerWidget(root)
    Component.onCompleted: if (service) service.registerWidget(root)
    Component.onDestruction: if (service) service.unregisterWidget(root)
    // The bar gives each section no limit, so a long task name would run into
    // the next section. `textRoom` is how wide the text may grow: its width now
    // plus the gap to that section, less a margin.
    property real textRoom: Infinity
    function measureRoom() {
        if (button.vertical || !root.service || root.service.barText === "") { textRoom = Infinity; return; }
        var top = root, region = "";
        for (var p = root; p; p = p.parent) {
            if (!region && typeof p.region === "string") region = p.region;
            top = p;
        }
        var boxes = [];
        sections.forEach(function(item) {
            if (item.width <= 0) return;
            var at = item.mapToItem(top, 0, 0);
            boxes.push({region: item.region, left: at.x, right: at.x + item.width});
        });
        textRoom = Math.max(0, label.width + Bar.sectionGap(region, boxes) - Style.space(16));
    }
    // Track visible bar sections, including changes in neighbouring widgets.
    readonly property var sections: {
        if (button.vertical || !service || !service.barText) return [];
        var top = root, items = [];
        while (top.parent) top = top.parent;
        function collect(item) {
            if (!item.visible) return;
            if (item.region && (item.entries !== undefined || item.entry !== undefined)) items.push(item);
            else for (var i = 0; i < item.children.length; i++) collect(item.children[i]);
        }
        collect(top);
        return items;
    }
    onSectionsChanged: Qt.callLater(measureRoom)
    Instantiator {
        model: root.sections
        delegate: Connections {
            required property var modelData
            target: modelData
            function onXChanged() { Qt.callLater(root.measureRoom); }
            function onWidthChanged() { Qt.callLater(root.measureRoom); }
        }
    }
    onOpenedChanged: if (opened && service) { taskList.openPanel(); if (Date.now() - service.lastSync > 15000) service.refresh(); }

    WidgetButton {
        id: button
        anchors.fill: parent
        bar: root.bar
        labelVisible: false
        hasVisualContent: true
        horizontalMargin: 7.5
        fixedWidth: vertical ? barSize : readout.implicitWidth + scaledHorizontalMargin * 2
        fixedHeight: vertical ? readout.implicitHeight + scaledVerticalPadding * 2 : barSize
        tooltipText: !root.service ? "" : root.service.error ? root.service.error
            : (root.service.barTasks.length ? Bar.tooltip(root.service.barTasks, root.service.now.getTime()) + "\n\n" : "") + Fr.t("text.todoist_aujourdhui_clic_droit_ajout_rapide")
        onPressed: function(mouseButton) {
            if (mouseButton === Qt.RightButton && root.bar && root.bar.shell) { root.close(); root.bar.shell.summon(root.moduleName, "{}"); }
            else if (mouseButton === Qt.MiddleButton && root.service) root.service.refresh(true);
            else root.toggle();
        }
        Grid {
            id: readout
            anchors.centerIn: parent
            columns: button.vertical ? 1 : 2
            spacing: Style.space(5)
            verticalItemAlignment: Grid.AlignVCenter
            Item {
                width: Style.bar.iconSize
                height: Style.bar.iconCanvas
                BarIconContent {
                    anchors.fill: parent
                    sourceComponent: Component {
                        Tasks.TodoistIcon { color: button.foreground }
                    }
                }
            }

            Row {
                id: label
                objectName: "barReadout"
                visible: root.service && root.service.loaded && root.service.barMode !== "icon"
                onWidthChanged: Qt.callLater(root.measureRoom)
                // A vertical bar has no room for a task name. When the name
                // does not fit, it is shortened, then dropped, then the count shows.
                readonly property string stage: {
                    if (!root.service || root.service.barText === "" || button.vertical) return "count";
                    var detail = detailMetrics.advanceWidth;
                    if (root.textRoom >= titleMetrics.advanceWidth + separatorMetrics.advanceWidth + detail) return "full";
                    if (root.textRoom >= shortMetrics.advanceWidth + separatorMetrics.advanceWidth + detail) return "short";
                    return root.textRoom >= detail ? "detail" : "count";
                }
                Text {
                    objectName: "barTitle"
                    textFormat: Text.PlainText
                    visible: label.stage === "full" || label.stage === "short"
                    width: label.stage === "short" ? Math.max(0, root.textRoom - separatorMetrics.advanceWidth - detailMetrics.advanceWidth) : titleMetrics.advanceWidth
                    text: root.service ? root.service.barTitle : ""
                    elide: Text.ElideRight
                    font.family: button.fontFamily; font.pixelSize: button.fontSize
                    color: button.foreground
                }
                Text {
                    id: barDetail
                    objectName: "barDetail"
                    textFormat: Text.PlainText
                    text: !root.service ? "" : label.stage === "count" ? root.service.todayCount
                        : (label.stage === "detail" ? "" : separatorMetrics.text) + root.service.barDetail
                    font.family: button.fontFamily; font.pixelSize: button.fontSize
                    color: button.foreground
                }
                TextMetrics { id: titleMetrics; font.family: button.fontFamily; font.pixelSize: button.fontSize; text: root.service ? root.service.barTitle : "" }
                TextMetrics { id: shortMetrics; font: titleMetrics.font; text: "Abc…" }
                TextMetrics { id: separatorMetrics; font: titleMetrics.font; text: " · " }
                TextMetrics { id: detailMetrics; font: titleMetrics.font; text: root.service ? root.service.barDetail : "" }
            }
        }
    }
    KeyboardPanel {
        id: panel
        anchorItem: root; owner: root; bar: root.bar
        open: root.opened && root.service !== null
        focusTarget: taskList
        contentWidth: fittedContentWidth(Style.space(root.service ? root.service.panelWidth : 420))
        contentHeight: fittedContentHeight(taskList.preferredHeight, Style.space(root.service ? root.service.panelHeight : 560))
        Tasks.TaskList {
            id: taskList
            anchors.fill: parent
            service: root.service
            onCloseRequested: root.close()
        }
    }
}
