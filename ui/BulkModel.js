.import "../i18n/Fr.js" as Fr
.import "../Model.js" as Model
.import "EditModel.js" as Edit

function visibleIds(rows) {
    return rows.filter(function(r) { return r.kind === "task"; }).map(function(r) { return String(r.task.id); })
        .filter(function(id, i, ids) { return ids.indexOf(id) === i; });
}
function toggle(ids, id) {
    id = String(id);
    return ids.indexOf(id) < 0 ? ids.concat([id]) : ids.filter(function(value) { return value !== id; });
}
function roots(selected, tasks) {
    var ids = selected.map(function(t) { return String(t.id); }), map = Model.byId(tasks);
    return selected.filter(function(task) {
        var parent = task.parent_id, seen = {};
        while (parent && !seen[parent]) {
            if (ids.indexOf(String(parent)) >= 0) return false;
            seen[parent] = true;
            parent = map[parent] && map[parent].parent_id;
        }
        return true;
    });
}
function scheduledDate(value, now) {
    var date = new Date(now);
    if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 9) date.setDate(date.getDate() + value);
    else if (value === "tomorrow") date.setDate(date.getDate() + 1);
    else if (value === "weekend") date.setDate(date.getDate() + ((6 - date.getDay() + 7) % 7 || 7));
    else if (value === "nextweek") date.setDate(date.getDate() + ((8 - date.getDay()) % 7 || 7));
    return Model.dateKey(date);
}
function commands(tasks, ids, action, value, now) {
    var selected = tasks.filter(function(t) { return ids.indexOf(String(t.id)) >= 0; }), result = [];
    function add(type, args, temporary) {
        var command = {type: type, uuid: Model.uuid(), args: args};
        if (temporary) command.temp_id = Model.uuid();
        result.push(command);
        return command;
    }
    if (["complete", "delete", "move", "duplicate"].indexOf(action) >= 0) selected = roots(selected, tasks);
    var children = action === "duplicate" ? Model.groupBy(tasks, "parent_id") : null;
    function duplicate(task, parentId) {
        var args = {content: task.content, description: task.description || "", project_id: task.project_id, priority: task.priority || 1, labels: (task.labels || []).slice()};
        ["due", "deadline", "duration", "section_id", "responsible_uid"].forEach(function(key) { if (task[key]) args[key] = task[key]; });
        if (parentId || task.parent_id) args.parent_id = parentId || task.parent_id;
        var command = add("item_add", args, true);
        (children[task.id] || []).forEach(function(child) { duplicate(child, command.temp_id); });
    }
    selected.forEach(function(task) {
        var args = {id: String(task.id)};
        if (action === "complete" || action === "delete") { add(action === "complete" ? "item_close" : "item_delete", args); return; }
        if (action === "duplicate") { duplicate(task, null); return; }
        if (action === "move") {
            if (!value || (!value.section_id && !value.project_id)) throw new Error(Fr.t("text.choisissez_un_projet_ou_une_section"));
            add("item_move", Object.assign(args, value.section_id ? {section_id: value.section_id} : {project_id: value.project_id})); return;
        }
        if (action === "reminder") {
            if (!String(value || "").trim()) throw new Error(Fr.t("text.indiquez_lheure_du_rappel"));
            add("reminder_add", Edit.reminderArgs(value, task.id), true); return;
        }
        if (action === "priority") {
            if ([1, 2, 3, 4].indexOf(value) < 0) throw new Error(Fr.t("text.choisissez_une_priorite"));
            args.priority = value;
        } else if (action === "date") {
            if (!value) args.due = null;
            else {
                var due = task.due || {}, date = scheduledDate(value, now);
                args.due = {date: date + (due.date && due.date.length > 10 ? due.date.slice(10) : "")};
                if (due.timezone) args.due.timezone = due.timezone;
                if (due.is_recurring) { args.due.string = due.string; args.due.is_recurring = true; if (due.lang) args.due.lang = due.lang; }
            }
        } else if (action === "customDate") {
            if (!String(value || "").trim()) throw new Error(Fr.t("text.indiquez_une_date"));
            args.due = {string: Edit.normalizeDate(value.trim())};
            if (/^aujourd’hui(?:\s|$)/i.test(args.due.string)) args.due.lang = "fr";
            if ((task.due || {}).timezone) args.due.timezone = task.due.timezone;
        } else if (action === "deadline") args.deadline = value ? {date: Edit.deadlineDate(value, now)} : null;
        else throw new Error(Fr.t("text.action_inconnue"));
        add("item_update", args);
    });
    return result;
}

function acceptBatch(job, batch, data, message) {
    var statuses = data && data.sync_status || {}, failed = [];
    batch.forEach(function(command) {
        if (message || statuses[command.uuid] !== "ok") failed.push(command);
        else job.saved++;
    });
    job.commands = failed.concat(job.commands.slice(batch.length));
    // Duplicated children may be sent in a later batch than their parent.
    var mapping = data && data.temp_id_mapping || {};
    job.commands.forEach(function(command) {
        if (mapping[command.args.parent_id]) command.args.parent_id = mapping[command.args.parent_id];
    });
    return failed;
}
