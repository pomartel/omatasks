import "i18n/Fr.js" as Fr
import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Hyprland
import Quickshell.Wayland
import "Model.js" as Model
import "ui/OrderModel.js" as Order
import "ui/BulkModel.js" as Bulk
import "ui/NotifyModel.js" as Notify
import "ui/BarModel.js" as Bar

Item {
    id: root
    property var shell: null
    property var manifest: null
    property string token: ""
    property bool storageReady: false
    property bool preferencesLoaded: false
    property bool enableShortcuts: true
    property bool enableNotifications: true
    property alias shortcut: shortcuts
    property bool loaded: false
    property bool loading: false
    property bool saving: false
    property bool connecting: false
    property string error: ""
    property string syncToken: "*"
    property var tasks: []
    property var projects: []
    property var sections: []
    property var labels: []
    property var collaborators: []
    property var reminders: []
    property var completedInfo: []
    property var user: ({})
    property var preferences: ({})
    readonly property string selectedView: ["today", "upcoming", "inbox"].indexOf(preferences.selectedView) >= 0 ? preferences.selectedView : "today"
    property var requests: []
    property var completionIds: ({})
    property var lastCompletion: null
    property bool completingTask: false
    property bool undoRequested: false
    property var reorderCache: ({})
    property var pendingReorder: null
    property var bulkRetry: null
    property int generation: 0
    property int lastNetworkStatus: 0
    property real lastSync: 0
    property real retryAfter: 0
    property real nextSyncRetry: 0
    property bool syncTooLarge: false
    property bool ingesting: false
    property int syncFailures: 0
    property date now: clock.date
    property var widgets: []
    property real startedAt: Date.now()
    property var shownAlerts: ({})
    property var snoozed: ({})
    property var pendingAlerts: ({})
    readonly property string barMode: Bar.mode(preferences.barTask || "count")
    readonly property var barTasks: loaded ? Bar.selection(barMode, tasks, user.id, now.getTime()) : []
    readonly property string barText: Bar.label(barTasks, now.getTime())
    readonly property string barTitle: Bar.title(barTasks)
    readonly property string barDetail: Bar.detail(barTasks, now.getTime())
    readonly property var notifySettings: Notify.settings(preferences)
    readonly property bool notifying: enableNotifications && preferencesLoaded && configured && notifySettings.enabled
    readonly property string notifierPath: decodeURIComponent(Qt.resolvedUrl("Notifier.py").toString().replace(/^file:\/\//, ""))
    // The bar uses a terminal font. Task text follows the desktop's UI font.
    readonly property string fontFamily: Qt.application.font.family
    readonly property bool configured: token.length > 0
    readonly property var projectMap: Model.byId(projects)
    readonly property var sectionMap: Model.byId(sections)
    readonly property int panelWidth: Math.max(360, Math.min(1000, Number(preferences.panelWidth) || 420))
    readonly property int panelHeight: Math.max(280, Math.min(1200, Number(preferences.panelHeight) || 560))
    readonly property string today: Model.dateKey(now)
    readonly property var childrenByParent: Model.groupBy(tasks, "parent_id")
    readonly property var remindersByTask: Model.groupBy(reminders, "item_id")
    readonly property var peopleById: Model.byId(collaborators)
    readonly property var completedByTask: {
        var index = Object.create(null);
        completedInfo.forEach(function(info) { if (info.item_id != null) index[info.item_id] = info; });
        return index;
    }
    readonly property int todayCount: tasks.filter(function(t) {
        return Model.inView(t, "today", today, projectMap) && Model.matches(t, Model.DEFAULT_VIEW, user.id, today);
    }).length
    property string stateDir: (Quickshell.env("XDG_CONFIG_HOME") || Quickshell.env("HOME") + "/.config") + "/omatasks-fr"

    signal taskAdded()
    signal taskUpdated(string taskId)
    signal taskCompleted(string taskId)
    signal connected()
    signal operationFailed(string message)
    signal taskActionFinished()

    function registerWidget(widget) { if (widgets.indexOf(widget) < 0) widgets = widgets.concat([widget]); }
    function unregisterWidget(widget) { widgets = widgets.filter(function(w) { return w !== widget; }); }
    function closePanels() { widgets.forEach(function(w) { w.close(); }); }
    function openTodoist(task) {
        if (task && !task.id) return;
        var url = task ? "https://app.todoist.com/app/task/" + encodeURIComponent(task.id) : "https://app.todoist.com";
        Quickshell.execDetached(["omarchy-launch-webapp", url]);
        closePanels();
    }
    function openPanel() {
        var name = Hyprland.focusedMonitor ? Hyprland.focusedMonitor.name : "";
        var widget = widgets.filter(function(w) { return w.QsWindow.window && w.QsWindow.window.screen.name === name; })[0] || widgets[0];
        if (widget) widget.open();
    }
    function togglePanel() {
        var monitor = Hyprland.focusedMonitor ? Hyprland.focusedMonitor.name : "";
        var widget = widgets.find(function(w) { return w.QsWindow.window && w.QsWindow.window.screen.name === monitor; }) || widgets[0];
        if (widget) { if (widget.opened) widget.close(); else widget.open(); }
    }
    IpcHandler {
        target: "pomartel.omatasks"
        function togglePanel(): void { root.togglePanel(); }
        function open(): void { root.openPanel(); }
        function close(): void { root.closePanels(); }
        function toggle(): void { root.togglePanel(); }
        function show(): void { root.openPanel(); }
        function hide(): void { root.closePanels(); }
        function quickAdd(): void { root.quickAdd(); }
        function status(): string { return JSON.stringify({connected: root.configured, loaded: root.loaded, loading: root.loading, taskCount: root.tasks.length, hasError: !!root.error, selectedView: root.selectedView, transport: "curl", lastNetworkStatus: root.lastNetworkStatus, lastSync: root.lastSync, syncFailures: root.syncFailures}); }
    }
    function viewOptions(view) { return Object.assign({}, Model.DEFAULT_VIEW, view === "inbox" ? {assignee: "all"} : {}, preferences[view] || {}); }
    function selectView(view) {
        if (["today", "upcoming", "inbox"].indexOf(view) < 0 || view === selectedView) return;
        preferences = Object.assign({}, preferences, {selectedView: view});
        if (storageReady) settingsFile.setText(JSON.stringify(preferences));
    }

    function quickAdd() {
        closePanels();
        if (shell) shell.summon(manifest && manifest.id ? manifest.id : "crmne.todoist", "{}");
    }
    function setOption(view, key, value) {
        var next = Object.assign({}, preferences), options = viewOptions(view);
        options[key] = value;
        next[view] = options;
        preferences = next;
        if (storageReady) settingsFile.setText(JSON.stringify(next));
    }
    function resetView(view) {
        var next = Object.assign({}, preferences);
        delete next[view]; preferences = next;
        if (storageReady) settingsFile.setText(JSON.stringify(next));
    }
    function saveShortcut(value) {
        preferences = Object.assign({}, preferences, {quickAddShortcut: value});
        if (storageReady) settingsFile.setText(JSON.stringify(preferences));
    }
    function setBarMode(value) {
        if (Bar.MODES.indexOf(value) < 0) return;
        preferences = Object.assign({}, preferences, {barTask: value});
        if (storageReady) settingsFile.setText(JSON.stringify(preferences));
    }
    function setNotification(key, value) {
        var next = Object.assign({}, preferences), options = Notify.settings(preferences);
        if (key === "recapTime") value = Notify.normalClock(value);
        if (!(key in options) || value === "") return false;
        options[key] = value;
        next.notifications = options;
        preferences = next;
        if (storageReady) settingsFile.setText(JSON.stringify(next));
        return true;
    }
    function setPanelSize(key, value) {
        if (key !== "panelWidth" && key !== "panelHeight") return;
        var next = Object.assign({}, preferences);
        next[key] = Math.max(key === "panelWidth" ? 360 : 280, Math.min(key === "panelWidth" ? 1000 : 1200, Math.round(Number(value))));
        if (!isFinite(next[key])) return;
        preferences = next;
        if (storageReady) settingsFile.setText(JSON.stringify(preferences));
    }
    function cancelRequests() {
        nextSyncRetry = 0;
        generation++;
        var old = requests; requests = [];
        old.forEach(function(r) { r.done = true; r.transport.dispose(); });
        loading = false; saving = false; connecting = false;
        completingTask = false; undoRequested = false;
        if (pendingReorder) finishReorder(false);
    }
    function applyToken(value) {
        cancelRequests();
        shownAlerts = {}; snoozed = {}; pendingAlerts = {};
        token = String(value || "").trim();
        tasks = []; projects = []; sections = []; labels = []; collaborators = []; reminders = []; completedInfo = []; user = {};
        syncToken = "*"; loaded = false; error = ""; retryAfter = 0; lastSync = 0;
        syncFailures = 0; syncTooLarge = false;
        completionIds = {};
        lastCompletion = null;
        reorderCache = {};
        bulkRetry = null;
        if (configured) refresh();
    }
    function connectToken(value) {
        if (connecting || saving || !storageReady) return;
        var candidate = value.trim();
        if (!candidate || /\s/.test(candidate)) { error = Fr.t("text.collez_le_jeton_api_des_parametres_developpeur_de_todoist"); return; }
        connecting = true; error = "";
        request("POST", "/sync", {sync_token: "*", resource_types: ["user"]}, candidate, function(data, message) {
            if (message) { connecting = false; error = message; return; }
            credentialWriter.pendingToken = candidate;
            credentialWriter.running = true;
        });
    }
    function disconnect() {
        if (saving || connecting) return;
        connecting = true;
        credentialWriter.pendingToken = "";
        credentialWriter.running = true;
    }
    Component { id: httpRequest; HttpRequest {} }
    function request(method, path, body, credential, callback, requestId) {
        var transport = httpRequest.createObject(root), epoch = generation;
        var entry = {transport: transport, done: false};
        function finish(data, message, status) {
            if (entry.done) return;
            entry.done = true;
            requests = requests.filter(function(r) { return r !== entry; });
            transport.dispose();
            lastNetworkStatus = status;
            if (epoch === generation) callback(data, message, status);
        }
        entry.timeout = function() { finish(null, Model.errorMessage(0), 0); };
        requests = requests.concat([entry]);
        var headers = {Authorization: "Bearer " + credential,
                       "Content-Type": path === "/sync" ? "application/x-www-form-urlencoded" : "application/json"};
        if (requestId) headers["X-Request-Id"] = requestId;
        var payload = body === null ? "" : JSON.stringify(body);
        if (path === "/sync") payload = Object.keys(body).map(function(key) {
            return encodeURIComponent(key) + "=" + encodeURIComponent(typeof body[key] === "string" ? body[key] : JSON.stringify(body[key]));
        }).join("&");
        transport.timeoutCallback = entry.timeout;
        transport.send(method, Model.API_BASE + path, payload, headers, function(response) {
            if (entry.done || epoch !== generation) return;
            if (response.tooLarge) { finish(null, Fr.t("error.response_too_large"), 413); return; }
            var status = response.status;
            if (status < 200 || status >= 300) {
                if (status === 429) root.retryAfter = Date.now() + Math.max(60, Number(response.retryAfter) || 60) * 1000;
                finish(null, Model.errorMessage(status), status); return;
            }
            try { var data = response.body ? JSON.parse(response.body) : {}; }
            catch (e) { finish(null, Fr.t("error.response_unreadable"), 502); return; }
            finish(data, "", status);
        });
    }
    function syncRequest(commands, callback) {
        var payload = {sync_token: syncToken, resource_types: ["items", "projects", "sections", "labels", "user", "collaborators", "reminders", "completed_info"]};
        if (commands) payload.commands = commands;
        request("POST", "/sync", payload, token, callback);
    }
    function ingest(data) {
        ingesting = true;
        try { applySync(data); } finally { ingesting = false; }
    }
    function applySync(data) {
        var full = data.full_sync === true;
        function changed(items) { return full || Model.asArray(items).length > 0; }
        function visible(item) { return !item.is_archived; }
        var next = changed(data.items) ? Model.merge(tasks, data.items, full).filter(Model.active) : tasks;
        if (data.day_orders && Object.keys(data.day_orders).length) {
            var ordered = next;
            next.forEach(function(t, index) {
                var order = data.day_orders[t.id];
                if (order === undefined || order === t.day_order) return;
                if (ordered === next) ordered = next.slice();
                ordered[index] = Object.assign({}, t, {day_order: order});
            });
            next = ordered;
        }
        if (next !== tasks) tasks = next;
        if (changed(data.projects)) projects = Model.merge(projects, data.projects, full).filter(visible);
        if (changed(data.sections)) sections = Model.merge(sections, data.sections, full).filter(visible);
        if (changed(data.labels)) labels = Model.merge(labels, data.labels, full);
        if (changed(data.collaborators)) collaborators = Model.merge(collaborators, data.collaborators, full);
        if (changed(data.reminders)) reminders = Model.merge(reminders, data.reminders, full);
        if (changed(data.completed_info)) completedInfo = Model.mergeCompleted(completedInfo, data.completed_info, full);
        if (data.user) user = data.user;
        syncToken = data.sync_token || "*";
        loaded = true; lastSync = Date.now();
    }
    function scheduleSyncRetry(message) {
        syncFailures = Math.min(syncFailures + 1, 7);
        var delay = Math.min(300000, 5000 * Math.pow(2, syncFailures - 1));
        nextSyncRetry = Math.max(Date.now() + delay, retryAfter);
        error = message + Fr.t("text.nouvel_essai_automatique");
    }
    function refresh(manual) {
        if (!configured || loading || saving || connecting || Date.now() < retryAfter) return;
        if (manual !== true && (syncTooLarge || Date.now() < nextSyncRetry)) return;
        nextSyncRetry = 0;
        syncTooLarge = false;
        loading = true;
        syncRequest(null, function(data, message, status) {
            loading = false;
            if (message) {
                if (status === 413) syncTooLarge = true;
                if (status === 0 || status === 408 || status === 429 || status >= 500) scheduleSyncRetry(message);
                else error = message;
                return;
            }
            if (!data || !data.sync_token) { scheduleSyncRetry(Fr.t("error.sync_incomplete")); return; }
            ingest(data); error = ""; syncFailures = 0;
        });
    }
    function beginWrite() {
        if (!configured || saving || connecting || Date.now() < retryAfter) return false;
        // An older sync must never restore a task after a successful completion.
        cancelRequests(); saving = true; error = "";
        return true;
    }
    function addTask(text, requestId) {
        if (!text.trim() || !beginWrite()) return false;
        request("POST", "/tasks/quick", {text: text.trim(), auto_reminder: true}, token, function(data, message) {
            saving = false;
            if (message) { error = message; operationFailed(message); return; }
            taskAdded(); refresh();
        }, requestId);
        return true;
    }
    function completeTask(task) {
        if (!beginWrite()) return false;
        completingTask = true;
        var snapshot = JSON.parse(JSON.stringify(task));
        var key = task.id + ":" + String(task.updated_at || "") + ":" + String((task.due || {}).date || "");
        if (!completionIds[key]) completionIds[key] = Model.uuid();
        request("POST", "/tasks/" + encodeURIComponent(task.id) + "/close", null, token, function(data, message) {
            saving = false; completingTask = false;
            if (message) { undoRequested = false; error = message; operationFailed(message); return; }
            // Recurring tasks are rescheduled by Todoist, then restored by sync.
            tasks = tasks.filter(function(t) { return t.id !== task.id && t.parent_id !== task.id; });
            lastCompletion = {task: snapshot, uuid: Model.uuid()};
            delete completionIds[key];
            taskCompleted(String(task.id));
            if (undoRequested) { undoRequested = false; undoCompletion(); }
            else refresh();
        }, completionIds[key]);
        return true;
    }
    function undoCompletion() {
        if (completingTask) { undoRequested = true; return true; }
        if (!lastCompletion || !beginWrite()) return false;
        var record = lastCompletion, task = record.task;
        var recurring = task.due && task.due.is_recurring;
        var command = {type: recurring ? "item_update_date_complete" : "item_uncomplete", uuid: record.uuid, args: {id: String(task.id)}};
        if (recurring) { command.args.due = task.due; command.args.is_forward = false; }
        syncRequest([command], function(data, message) {
            saving = false;
            var result = data && data.sync_status && data.sync_status[command.uuid];
            if (data && data.sync_token) ingest(data);
            if (message || result !== "ok") {
                error = message || (result && result.error) || Fr.t("text.todoist_na_pas_confirme_lannulation_reessayez");
                operationFailed(error); return;
            }
            lastCompletion = null;
            error = ""; taskUpdated(String(task.id));
            if (!data.sync_token) refresh();
        });
        return true;
    }
    function updateTask(taskId, commands) {
        if (!commands.length || !beginWrite()) return false;
        syncRequest(commands, function(data, message) {
            saving = false;
            if (message) { error = message; operationFailed(message); return; }
            var status = data && data.sync_status || {};
            var failed = commands.filter(function(command) { return status[command.uuid] !== "ok"; });
            if (data && data.sync_token) ingest(data);
            if (failed.length) {
                var result = status[failed[0].uuid];
                message = (failed.length < commands.length ? Fr.t("text.certaines_modifications_ont_ete_enregistrees") : "") + (result && result.error ? result.error : Fr.t("text.todoist_na_pas_confirme_les_modifications_reessayez"));
                error = message; operationFailed(message); return;
            }
            error = ""; taskUpdated(String(taskId));
            if (!data.sync_token) refresh();
        });
        return true;
    }
    function applyTaskAction(ids, action, value) {
        if (!configured || saving || connecting || Date.now() < retryAfter) return false;
        var signature = JSON.stringify([ids.slice().sort(), action, value]);
        if (bulkRetry && bulkRetry.signature === signature) return retryTaskAction();
        var commands;
        try { commands = Bulk.commands(tasks, ids, action, value, now); }
        catch (e) { error = e.message; operationFailed(error); return false; }
        if (!commands.length || !beginWrite()) return false;
        bulkRetry = {signature: signature, commands: commands, saved: 0};
        sendTaskActionBatch(bulkRetry);
        return true;
    }
    function retryTaskAction() {
        if (!bulkRetry || !beginWrite()) return false;
        sendTaskActionBatch(bulkRetry);
        return true;
    }
    function sendTaskActionBatch(job) {
        var batch = job.commands.slice(0, 100);
        syncRequest(batch, function(data, message) {
            var failed = Bulk.acceptBatch(job, batch, data, message);
            if (data && data.sync_token) ingest(data);
            else syncToken = "*";
            if (failed.length) {
                var result = data && data.sync_status && data.sync_status[failed[0].uuid];
                saving = false;
                error = (job.saved ? job.saved + Fr.t("text.modifications_enregistrees") : "") + (message || (result && result.error) || Fr.t("text.todoist_na_pas_confirme_les_modifications")) + Fr.t("text.reessayez_pour_terminer_les_modifications_restantes");
                operationFailed(error); return;
            }
            if (job.commands.length) { sendTaskActionBatch(job); return; }
            bulkRetry = null; saving = false; error = "";
            taskActionFinished();
            if (!data || !data.sync_token) refresh();
        });
    }
    function finishReorder(success) {
        var pending = pendingReorder;
        if (!pending) return;
        pendingReorder = null;
        if (success) { reorderCache = {}; return; }
        tasks = Order.rollback(tasks, pending.patches, pending.previous);
        if (!pending.saved && viewOptions(pending.view).sorting === "manual") setOption(pending.view, "sorting", pending.sorting);
    }
    function reorderTasks(view, sourceId, targetId, after, groupKey) {
        if (!configured || saving || connecting || Date.now() < retryAfter) return false;
        var options = viewOptions(view), plan;
        try {
            var rows = Model.viewRows(tasks, projects, collaborators, options, view, user.id, now);
            plan = Order.plan(tasks, rows, view, sourceId, targetId, after, groupKey);
        } catch (e) { error = Fr.t("text.impossible_de_calculer_lordre_des_taches_actualisez_et_reessayez"); return false; }
        if (!plan) return false;
        if (!plan.commands.length) { setOption(view, "sorting", "manual"); return true; }
        if (!beginWrite()) return false;
        var signature = JSON.stringify(plan.commands);
        if (reorderCache.signature !== signature) reorderCache = {signature: signature, commands: plan.commands.map(function(c) { return Object.assign({uuid: Model.uuid()}, c); })};
        pendingReorder = {view: view, sorting: options.sorting, patches: plan.patches, previous: Order.before(tasks, plan.patches), commands: reorderCache.commands, offset: 0, saved: false};
        tasks = Order.apply(tasks, plan.patches);
        setOption(view, "sorting", "manual");
        sendReorderBatch();
        return true;
    }
    function sendReorderBatch() {
        var pending = pendingReorder, batch = pending.commands.slice(pending.offset, pending.offset + 100);
        syncRequest(batch, function(data, message) {
            var statuses = data && data.sync_status || {}, failed = [];
            batch.forEach(function(command) {
                if (message || statuses[command.uuid] !== "ok") { failed.push(command); return; }
                pending.saved = true;
                var ids = command.type === "item_update_day_orders" ? Object.keys(command.args.ids_to_orders) : [command.args.id];
                ids.forEach(function(id) { delete pending.patches[id]; });
            });
            if (failed.length) {
                var result = statuses[failed[0].uuid];
                message = message || (result && result.error) || Fr.t("text.todoist_na_pas_confirme_le_nouvel_ordre_reessayez");
                finishReorder(false);
                if (data && data.sync_token) ingest(data);
                // After an uncertain write, the next sync reconciles server state.
                else syncToken = "*";
                saving = false;
                error = (pending.saved ? Fr.t("text.certaines_taches_ont_ete_reordonnees") : Fr.t("text.impossible_denregistrer_lordre_des_taches")) + message;
                operationFailed(error); return;
            }
            if (data && data.sync_token) {
                tasks = Order.rollback(tasks, pending.patches, pending.previous);
                ingest(data);
                pending.previous = Order.before(tasks, pending.patches);
                tasks = Order.apply(tasks, pending.patches);
            }
            pending.offset += batch.length;
            if (pending.offset < pending.commands.length) { sendReorderBatch(); return; }
            finishReorder(true); saving = false; error = "";
            if (!data.sync_token) refresh();
        });
    }

    function notify(request) {
        if (!notifier.running) return false;
        request.account = String(user.id || "");
        if (request.marker) {
            request.receipt = Model.uuid();
            pendingAlerts[request.marker] = {receipt: request.receipt, id: request.id, at: Date.now()};
        }
        notifier.write(JSON.stringify(request) + "\n");
        return true;
    }
    function notifyTask(alert, nowMs) {
        var task = alert.task;
        return notify({id: "task:" + task.id, marker: alert.key, version: Notify.version(task, user.id), urgent: alert.urgent, title: Model.plain(task.content),
            body: Notify.taskBody(alert, nowMs, Model.projectPath(task.project_id, projectMap, task.section_id, sectionMap)),
            actions: [["default", Fr.t("text.ouvrir")], ["complete", Fr.t("text.terminer")], ["snooze", Fr.t("text.reporter_de_15_min")]]});
    }
    // `preview` sends the recap now, even if this morning's was already shown.
    function notifyRecap(preview) {
        var date = new Date(), summary = Notify.recap(tasks, projects, user.id, date);
        return notify({id: "recap", marker: preview === true ? "" : "recap-" + Model.dateKey(date), title: summary.title, body: summary.body, actions: [["default", Fr.t("text.ouvrir")]]});
    }
    function checkNotifications(idle) {
        if (!notifying || !loaded) return 60000;
        var nowMs = Date.now();
        for (var key in shownAlerts) if (nowMs - shownAlerts[key] > 2 * 86400000) delete shownAlerts[key];
        for (var marker in pendingAlerts) if (nowMs - pendingAlerts[marker].at > 60000) delete pendingAlerts[marker];
        for (var id in snoozed) if (nowMs - snoozed[id] > Notify.GRACE_MS) delete snoozed[id];
        var plan = Notify.plan(tasks, reminders, user.id, notifySettings, nowMs, startedAt - 60000,
                               Object.assign({}, shownAlerts, pendingAlerts), snoozed, idle);
        plan.alerts.forEach(function(alert) { notifyTask(alert, nowMs); });
        if (plan.recap) notifyRecap();
        return Math.max(1, plan.next - Date.now());
    }
    function answerNotification(line) {
        var answer;
        try { answer = JSON.parse(line); } catch (e) { return; }
        if (!answer || answer.account !== String(user.id || "")) return;
        if (answer.receipt) {
            var pending = pendingAlerts[answer.marker];
            if (!pending || pending.receipt !== answer.receipt) return;
            delete pendingAlerts[answer.marker];
            if (answer.delivered) {
                shownAlerts[answer.marker] = Date.now();
                var taskKey = pending.id.slice(5);
                if (answer.marker === taskKey + "@" + snoozed[taskKey]) delete snoozed[taskKey];
            }
            return;
        }
        var id = String(answer.id || ""), action = String(answer.action || "");
        var taskId = id.indexOf("task:") === 0 ? id.slice(5) : "";
        var task = tasks.filter(function(t) { return String(t.id) === taskId; })[0];
        if (action !== "default" && (!task || answer.version !== Notify.version(task, user.id))) return;
        if (action === "complete" && task) {
            if (!completeTask(task)) error = Fr.t("error.completion_busy", Model.plain(task.content));
        } else if (action === "snooze" && task) {
            var next = Object.assign({}, snoozed);
            next[taskId] = Date.now() + Notify.SNOOZE_MS;
            snoozed = next;
        } else if (action === "default") openPanel();
    }

    Process {
        id: initializeStorage
        command: ["sh", "-c", "umask 077; mkdir -p \"$1\" && chmod 700 \"$1\" && touch \"$1/token\" \"$1/views.json\" && chmod 600 \"$1/token\" \"$1/views.json\"", "todoist-storage", root.stateDir]
        running: true
        onExited: function(code) {
            if (code === 0) root.storageReady = true;
            else root.error = Fr.t("text.impossible_de_creer_le_dossier_des_reglages_todoist");
        }
    }
    FileView {
        id: tokenFile
        path: root.storageReady ? root.stateDir + "/token" : ""
        onLoaded: root.applyToken(text())
    }
    FileView {
        id: settingsFile
        path: root.storageReady ? root.stateDir + "/views.json" : ""
        onLoaded: {
            try { var data = JSON.parse(text() || "{}"); root.preferences = data && typeof data === "object" && !Array.isArray(data) ? data : {}; }
            catch (e) { root.preferences = {}; }
            root.preferencesLoaded = true;
        }
        onSaveFailed: root.error = Fr.t("text.impossible_denregistrer_les_preferences_daffichage")
    }
    ShortcutManager { id: shortcuts; service: root; enabled: root.enableShortcuts && root.preferencesLoaded }
    Process {
        id: credentialWriter
        property string pendingToken: ""
        command: ["sh", "-c", "umask 077; cat > \"$1/token.new\" && chmod 600 \"$1/token.new\" && mv -f \"$1/token.new\" \"$1/token\"", "todoist-token", root.stateDir]
        stdinEnabled: true
        onStarted: { write(pendingToken); stdinEnabled = false; }
        onExited: function(code) {
            stdinEnabled = true;
            root.connecting = false;
            if (code !== 0) { root.error = Fr.t("text.impossible_denregistrer_le_jeton_api_reessayez"); pendingToken = ""; return; }
            root.applyToken(pendingToken); pendingToken = "";
            root.connected();
        }
    }
    Process {
        id: notifier
        command: ["/usr/bin/python3", root.notifierPath]
        stdinEnabled: true
        stdout: SplitParser { onRead: function(line) { root.answerNotification(line); } }
        onStarted: root.queueNotifications()
        onExited: {
            root.pendingAlerts = {};
            if (root.notifying) notifierRestart.start();
        }
    }
    onNotifyingChanged: { notifier.running = notifying; queueNotifications(); }
    Component.onCompleted: notifier.running = notifying
    Timer { id: notifierRestart; interval: 30000; onTriggered: if (root.notifying) notifier.running = true }
    function queueNotifications() {
        if (notifying && loaded) Qt.callLater(runNotifications);
        else notificationTimer.stop();
    }
    function runNotifications() {
        notificationTimer.stop();
        if (!notifying || !loaded || !notifier.running) return;
        notificationTimer.interval = checkNotifications(idleMonitor.isIdle);
        notificationTimer.start();
    }
    onTasksChanged: queueNotifications()
    onRemindersChanged: queueNotifications()
    onLoadedChanged: queueNotifications()
    onNotifySettingsChanged: queueNotifications()
    onSnoozedChanged: queueNotifications()
    Timer { id: notificationTimer; onTriggered: root.runNotifications() }
    IdleMonitor {
        id: idleMonitor
        timeout: 120
        respectInhibitors: true
        onIsIdleChanged: root.queueNotifications()
    }
    SystemClock { id: clock; precision: SystemClock.Minutes }
    Timer { interval: 60000; running: root.configured; repeat: true; onTriggered: root.refresh() }
    Timer {
        running: root.configured && root.nextSyncRetry > 0 && !root.connecting && !root.saving
        interval: Math.max(1, Math.min(2147483647, root.nextSyncRetry - Date.now()))
        onTriggered: root.refresh()
    }
}
