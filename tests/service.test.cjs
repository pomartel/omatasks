// Run the service's JavaScript methods with controlled transport responses.
// Rendering and FileView/Process behavior are checked separately in Quickshell.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function service() {
    const wires = [];
    class Transport {
        constructor() { wires.push(this); }
        send(method, url, body, headers, callback) { Object.assign(this, {method, url, body, headers, callback}); }
        dispose() { this.aborted = true; }
        respond(status, body, headers = {}) {
            this.callback({status, body: typeof body === 'string' ? body : JSON.stringify(body), retryAfter: headers['Retry-After'] || ''});
        }
    }
    const Model = vm.createContext({ Fr: require("../i18n/Fr.js"), Date });
    vm.runInContext(fs.readFileSync('Model.js', 'utf8').replace(/^\.import.*$/gm, ''), Model);
    const Fractional = vm.createContext({ Fr: require("../i18n/Fr.js"),});
    vm.runInContext(fs.readFileSync('ui/Fractional.js', 'utf8').replace(/^\.import.*$/gm, ''), Fractional);
    const Order = vm.createContext({ Fr: require("../i18n/Fr.js"), Model, Fractional });
    vm.runInContext(fs.readFileSync('ui/OrderModel.js', 'utf8').replace(/^\.import.*$/gm, ''), Order);
    const Edit = vm.createContext({ Fr: require("../i18n/Fr.js"), Date });
    vm.runInContext(fs.readFileSync('ui/EditModel.js', 'utf8').replace(/^\.import.*$/gm, ''), Edit);
    const Bulk = vm.createContext({ Fr: require("../i18n/Fr.js"), Model, Edit, Date });
    vm.runInContext(fs.readFileSync('ui/BulkModel.js', 'utf8').replace(/^\.import.*$/gm, ''), Bulk);
    const ctx = vm.createContext({ Fr: require("../i18n/Fr.js"), completingTask: false, undoRequested: false, Order, preferences: {}, now: new Date(2026, 8, 15, 12), pendingReorder: null, reorderCache: {}, settingsFile: { setText() {} }, Model, httpRequest: {createObject() { return new Transport(); }}, Date, requests: [], completionIds: {}, generation: 0, token: 'test-token', configured: true, loading: false, saving: false, connecting: false, storageReady: true, error: '', retryAfter: 0, nextSyncRetry: 0, syncTooLarge: false, syncFailures: 0, syncToken: '*', tasks: [], projects: [], sections: [], labels: [], collaborators: [], reminders: [], completedInfo: [], user: {}, lastSync: 0, taskAdded() { ctx.added = true; }, taskUpdated(id) { ctx.updated = id; }, taskCompleted(id) { ctx.completed = id; }, operationFailed(message) { ctx.failed = message; } });
    ctx.root = ctx;
    const Bar = vm.createContext({ Fr: require("../i18n/Fr.js"), Model, Date });
    vm.runInContext(fs.readFileSync('ui/BarModel.js', 'utf8').replace(/^\.import.*$/gm, ''), Bar);
    ctx.Bar = Bar;
    const Notify = vm.createContext({ Fr: require("../i18n/Fr.js"), Model, Date });
    vm.runInContext(fs.readFileSync('ui/NotifyModel.js', 'utf8').replace(/^\.import.*$/gm, ''), Notify);
    ctx.sent = [];
    Object.assign(ctx, { Notify, notifySettings: Notify.settings({}), notifying: true, loaded: true, startedAt: 0, shownAlerts: {}, pendingAlerts: {}, snoozed: {}, projectMap: {}, sectionMap: {},
        notifier: { running: true, write(line) { ctx.sent.push(JSON.parse(line)); } } });
    ctx.Bulk = Bulk; ctx.bulkRetry = null; ctx.taskActionFinished = () => { ctx.bulkFinished = true; };
    const source = fs.readFileSync('Service.qml', 'utf8');
    const functions = [...source.matchAll(/^    function .+?\{[\s\S]*?^    \}/gm)].map(m => m[0]).join('\n');
    vm.runInContext(functions, ctx);
    return { s: ctx, wires };
}
function reorderFixture() {
    const fixture = service(), s = fixture.s;
    s.projects = [{id: 'inbox', name: 'Inbox', inbox_project: true}];
    s.user = {id: 'me'};
    s.tasks = ['a', 'b', 'c'].map((id, i) => ({id, content: id, project_id: 'inbox', priority: 1, day_order: i, order_key: 'a' + i, due: {date: '2026-09-15'}}));
    return fixture;
}
const commandsOf = request => JSON.parse(new URLSearchParams(request.body).get('commands'));
test('Reordering is optimistic, cancels stale sync, persists day order and switches to Manual', () => {
    const {s, wires} = reorderFixture();
    s.refresh();
    assert.equal(s.reorderTasks('today', 'c', 'a', false, ''), true);
    assert.equal(wires[0].aborted, true);
    assert.equal(s.saving, true);
    assert.equal(s.preferences.today.sorting, 'manual');
    assert.equal(s.tasks[2].day_order, 0);
    const commands = commandsOf(wires[1]);
    assert.equal(commands[0].type, 'item_update_day_orders');
    assert.deepEqual(commands[0].args.ids_to_orders, {c: 0, a: 1, b: 2});
    wires[0].respond(200, {sync_token: 'stale', day_orders: {c: 99}});
    assert.equal(s.tasks[2].day_order, 0);
    wires[1].respond(200, {sync_token: 'new', sync_status: {[commands[0].uuid]: 'ok'}, day_orders: {a: 1, b: 2, c: 0}});
    assert.equal(s.saving, false); assert.equal(s.pendingReorder, null);
    assert.equal(s.error, ''); assert.equal(s.syncToken, 'new');
});
test('Failed reorder rolls back order and sorting, and an uncertain retry reuses its command UUID', () => {
    const {s, wires} = reorderFixture();
    s.reorderTasks('today', 'c', 'a', false, '');
    const first = commandsOf(wires[0])[0];
    s.tasks[0].content = 'Concurrent title edit';
    wires[0].respond(503, {});
    assert.equal(s.preferences.today.sorting, 'smart');
    assert.equal(s.tasks[2].day_order, 2);
    assert.equal(s.tasks[0].content, 'Concurrent title edit');
    assert.equal(s.saving, false);
    assert.match(s.error, /Impossible d’enregistrer l’ordre/);
    s.reorderTasks('today', 'c', 'a', false, '');
    assert.equal(commandsOf(wires[1])[0].uuid, first.uuid);
    wires[1].respond(200, {sync_token: 'retry', sync_status: {[first.uuid]: 'ok'}});
    assert.equal(s.preferences.today.sorting, 'manual');
    assert.equal(s.tasks[2].day_order, 0);
});
test('HTTP 200 with a rejected reorder command rolls back and reports the API error', () => {
    const {s, wires} = reorderFixture();
    s.tasks = s.tasks.map(t => ({...t, due: null}));
    s.reorderTasks('inbox', 'c', 'a', false, '');
    const command = commandsOf(wires[0])[0];
    assert.deepEqual(Object.keys(command.args).sort(), ['id', 'order_key']);
    wires[0].respond(200, {sync_token: 'new', sync_status: {[command.uuid]: {error: 'Read-only project'}}});
    assert.equal(s.tasks[2].order_key, 'a2');
    assert.equal(s.preferences.inbox.sorting, 'smart');
    assert.match(s.error, /Read-only project/);
});
test('Account changes cancel pending reorders without restoring old account tasks', () => {
    const {s, wires} = reorderFixture();
    s.reorderTasks('today', 'c', 'a', false, '');
    const command = commandsOf(wires[0])[0];
    s.applyToken('another-token');
    assert.equal(s.pendingReorder, null);
    wires[0].respond(200, {sync_token: 'old', items: [{id: 'old-task'}], sync_status: {[command.uuid]: 'ok'}});
    assert.equal(s.tasks.length, 0);
    assert.equal(s.preferences.today.sorting, 'smart');
});
test('Large Inbox reorders batch commands and roll back only unconfirmed changes', () => {
    const {s, wires} = reorderFixture();
    s.tasks = Array.from({length: 120}, (_, i) => ({id: String(i), content: String(i), project_id: 'inbox', child_order: i, priority: 1}));
    assert.equal(s.reorderTasks('inbox', '119', '0', false, ''), true);
    const first = commandsOf(wires[0]);
    assert.equal(first.length, 100);
    wires[0].respond(200, {sync_token: 'batch-one', sync_status: Object.fromEntries(first.map(c => [c.uuid, 'ok']))});
    const second = commandsOf(wires[1]);
    assert.equal(second.length, 20);
    assert.equal(new URLSearchParams(wires[1].body).get('sync_token'), 'batch-one');
    wires[1].respond(500, {});
    assert.equal(s.saving, false);
    assert.equal(s.preferences.inbox.sorting, 'manual');
    assert.match(s.error, /Certaines tâches ont été réordonnées/);
    assert.equal(s.tasks.filter(t => t.order_key).length, 100);
});
test('Sync uses form encoding, Bearer auth and the incremental token', () => {
    const { s, wires } = service();
    s.refresh();
    const req = wires[0];
    assert.equal(req.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.equal(req.headers.Authorization, 'Bearer test-token');
    assert.ok(new URLSearchParams(req.body).get('resource_types').includes('items'));
    req.respond(200, { sync_token: 'next', full_sync: true, items: [{ id: 'a' }] });
    assert.equal(s.loaded, true);
    s.refresh();
    assert.equal(new URLSearchParams(wires[1].body).get('sync_token'), 'next');
});
test('Completing a recurring task uses close and syncs its next occurrence', () => {
    const { s, wires } = service();
    const task = { id: 'recurring', due: { date: '2026-09-15', is_recurring: true } };
    s.tasks = [task];
    s.completeTask(task);
    assert.match(wires[0].url, /\/tasks\/recurring\/close$/);
    wires[0].respond(200, null);
    wires[1].respond(200, { sync_token: 'next', items: [{ ...task, due: { date: '2026-09-16', is_recurring: true } }] });
    assert.equal(s.tasks[0].due.date, '2026-09-16');
});
test('A write cancels an older sync so stale responses cannot restore completed tasks', () => {
    const { s, wires } = service();
    s.refresh();
    s.addTask('Buy milk tomorrow p2', 'stable-request-id');
    assert.equal(wires[0].aborted, true);
    wires[0].respond(200, { sync_token: 'stale', items: [{ id: 'stale' }] });
    assert.equal(s.tasks.length, 0);
    assert.equal(wires[1].headers['X-Request-Id'], 'stable-request-id');
    assert.equal(JSON.parse(wires[1].body).text, 'Buy milk tomorrow p2');
});
test('Failed additions keep a recoverable error and never emit success', () => {
    const { s, wires } = service();
    s.addTask('Draft', 'same-id');
    wires[0].respond(500, {});
    assert.equal(s.saving, false);
    assert.equal(s.added, undefined);
    assert.ok(s.failed.includes('500'));
    assert.equal(s.addTask('Draft', 'same-id'), true);
    assert.equal(wires[1].headers['X-Request-Id'], 'same-id');
});
test('Rate limits back off; timeouts release loading state', () => {
    const { s, wires } = service();
    s.refresh(); wires[0].respond(429, {}, { 'Retry-After': '120' });
    s.refresh(); assert.equal(wires.length, 1);
    s.retryAfter = 0;
    s.refresh(true); s.requests[0].timeout();
    assert.equal(s.loading, false);
    assert.ok(s.error.includes('connexion'));
});
test('Changing accounts ignores the previous account’s in-flight response', () => {
    const { s, wires } = service();
    s.refresh(); s.applyToken('replacement');
    wires[0].respond(200, { sync_token: 'old-account', items: [{ id: 'private-old-task' }] });
    assert.equal(s.tasks.length, 0);
    assert.equal(s.token, 'replacement');
});
test('Retrying an uncertain recurring completion reuses its request ID', () => {
    const { s, wires } = service();
    const task = { id: 'daily', updated_at: '2026-09-15', due: { date: '2026-09-15', is_recurring: true } };
    s.completeTask(task);
    wires[0].respond(0, '');
    s.completeTask(task);
    assert.equal(wires[0].headers['X-Request-Id'], wires[1].headers['X-Request-Id']);
});
test('Task edits use Sync commands, check command statuses and ingest the server result', () => {
    const { s, wires } = service();
    s.tasks = [{id: 'task', content: 'Before'}];
    const commands = [{uuid: 'edit-id', type: 'item_update', args: {id: 'task', content: 'After'}}];
    assert.equal(s.updateTask('task', commands), true);
    const body = new URLSearchParams(wires[0].body);
    assert.deepEqual(JSON.parse(body.get('commands')), commands);
    wires[0].respond(200, {sync_token: 'next', sync_status: {'edit-id': 'ok'}, items: [{id: 'task', content: 'After'}]});
    assert.equal(s.updated, 'task'); assert.equal(s.tasks[0].content, 'After'); assert.equal(s.saving, false);
});
test('Partial edit failures retain synced changes and report failure, even with HTTP 200', () => {
    const { s, wires } = service();
    const commands = [{uuid: 'move', type: 'item_move', args: {id: 'task', project_id: 'new'}}, {uuid: 'edit', type: 'item_update', args: {id: 'task', due: {string: 'invalid'}}}];
    s.updateTask('task', commands);
    wires[0].respond(200, {sync_token: 'next', sync_status: {move: 'ok', edit: {error: 'Invalid date'}}, items: [{id: 'task', project_id: 'new'}]});
    assert.equal(s.updated, undefined); assert.match(s.failed, /Certaines modifications.*Invalid date/);
    assert.equal(s.tasks[0].project_id, 'new'); assert.equal(s.saving, false);
});
test('An uncertain task edit can retry the same command UUID without reporting false success', () => {
    const { s, wires } = service();
    const commands = [{uuid: 'stable', type: 'reminder_add', args: {item_id: 'task', minute_offset: 30, type: 'absolute'}}];
    s.updateTask('task', commands); wires[0].respond(0, '');
    assert.equal(s.updated, undefined);
    s.updateTask('task', commands);
    assert.equal(JSON.parse(new URLSearchParams(wires[1].body).get('commands'))[0].uuid, 'stable');
    wires[1].respond(200, {sync_token: 'next'});
    assert.equal(s.updated, undefined); assert.match(s.failed, /pas confirmé/);
});
test('Bulk writes cancel stale syncs, deduplicate tasks and ingest confirmed changes', () => {
    const {s, wires} = reorderFixture();
    s.refresh();
    assert.equal(s.applyTaskAction(['a', 'b', 'a'], 'priority', 4), true);
    assert.equal(wires[0].aborted, true);
    const commands = commandsOf(wires[1]);
    assert.deepEqual(commands.map(c => c.args), [{id: 'a', priority: 4}, {id: 'b', priority: 4}]);
    wires[1].respond(200, {sync_token: 'bulk', sync_status: Object.fromEntries(commands.map(c => [c.uuid, 'ok'])), items: [{...s.tasks[0], priority: 4}, {...s.tasks[1], priority: 4}]});
    assert.equal(s.tasks[0].priority, 4); assert.equal(s.tasks[2].priority, 1);
    assert.equal(s.saving, false); assert.equal(s.bulkFinished, true); assert.equal(s.bulkRetry, null);
});
test('A partial bulk failure retries only unconfirmed commands with their original UUIDs', () => {
    const {s, wires} = reorderFixture();
    s.applyTaskAction(['a', 'b', 'c'], 'duplicate', null);
    const first = commandsOf(wires[0]);
    wires[0].respond(200, {sync_token: 'partial', sync_status: {[first[0].uuid]: 'ok', [first[1].uuid]: {error: 'Project unavailable'}}});
    assert.equal(s.bulkFinished, undefined); assert.match(s.error, /1 modifications enregistrées.*Project unavailable/);
    assert.equal(s.bulkRetry.commands.length, 2);
    assert.equal(s.applyTaskAction(['c', 'b', 'a'], 'duplicate', null), true);
    assert.deepEqual(commandsOf(wires[1]), first.slice(1));
    wires[1].respond(200, {sync_token: 'done', sync_status: Object.fromEntries(first.slice(1).map(c => [c.uuid, 'ok']))});
    assert.equal(s.bulkFinished, true); assert.equal(s.bulkRetry, null);
});
test('Bulk batches stop on a transport error and retain later tasks for an explicit retry', () => {
    const {s, wires} = reorderFixture();
    s.tasks = Array.from({length: 205}, (_, i) => ({id: String(i), content: 'Task ' + i}));
    s.applyTaskAction(s.tasks.map(t => t.id), 'priority', 3);
    const first = commandsOf(wires[0]); assert.equal(first.length, 100);
    wires[0].respond(200, {sync_token: 'first', sync_status: Object.fromEntries(first.map(c => [c.uuid, 'ok']))});
    const second = commandsOf(wires[1]); assert.equal(second.length, 100);
    assert.equal(new URLSearchParams(wires[1].body).get('sync_token'), 'first');
    wires[1].respond(503, {});
    assert.equal(s.saving, false); assert.equal(s.bulkRetry.commands.length, 105); assert.equal(s.syncToken, '*');
    assert.equal(s.retryTaskAction(), true);
    assert.deepEqual(commandsOf(wires[2]), second);
    wires[2].respond(200, {sync_token: 'second', sync_status: Object.fromEntries(second.map(c => [c.uuid, 'ok']))});
    const last = commandsOf(wires[3]); assert.equal(last.length, 5);
    wires[3].respond(200, {sync_token: 'last', sync_status: Object.fromEntries(last.map(c => [c.uuid, 'ok']))});
    assert.equal(s.bulkFinished, true); assert.equal(s.saving, false);
});
test('Duplicate subtask parents are resolved across batch boundaries', () => {
    const {s, wires} = reorderFixture();
    s.tasks = Array.from({length: 101}, (_, i) => ({id: String(i), content: 'Task ' + i, project_id: 'inbox', parent_id: i ? String(i - 1) : null}));
    s.applyTaskAction(['0'], 'duplicate', null);
    const first = commandsOf(wires[0]);
    wires[0].respond(200, {sync_token: 'first', sync_status: Object.fromEntries(first.map(c => [c.uuid, 'ok'])), temp_id_mapping: {[first[99].temp_id]: 'new-parent'}});
    assert.equal(commandsOf(wires[1])[0].args.parent_id, 'new-parent');
});
test('Bulk recurring completions use close and trust the new occurrence returned by sync', () => {
    const {s, wires} = reorderFixture();
    s.tasks[0].due.is_recurring = true;
    s.applyTaskAction(['a'], 'complete', null);
    const command = commandsOf(wires[0])[0]; assert.equal(command.type, 'item_close');
    wires[0].respond(200, {sync_token: 'next', sync_status: {[command.uuid]: 'ok'}, items: [{...s.tasks[0], due: {date: '2026-09-16', is_recurring: true}}]});
    assert.equal(s.tasks[0].due.date, '2026-09-16'); assert.equal(s.bulkFinished, true);
});
test('Account changes discard bulk retries and ignore a previous account’s in-flight batch', () => {
    const {s, wires} = reorderFixture();
    s.applyTaskAction(['a', 'b'], 'delete', null);
    const commands = commandsOf(wires[0]);
    s.applyToken('new-account');
    wires[0].respond(200, {sync_token: 'old', sync_status: Object.fromEntries(commands.map(c => [c.uuid, 'ok'])), items: [{id: 'old-task'}]});
    assert.equal(s.tasks.length, 0); assert.equal(s.bulkRetry, null); assert.equal(s.bulkFinished, undefined);
});

test('Transient sync failures back off to five minutes, preserve tasks and recover with the same token', () => {
    const {s, wires} = service();
    let now = Date.now();
    s.Date = class extends Date { static now() { return now; } };
    s.tasks = [{id: 'cached'}]; s.syncToken = 'incremental';
    for (const delay of [5000, 10000, 20000, 40000, 80000, 160000, 300000, 300000]) {
        s.refresh();
        wires.at(-1).respond(503, {});
        assert.equal(s.nextSyncRetry, now + delay);
        assert.equal(s.tasks[0].id, 'cached');
        assert.equal(s.token, 'test-token');
        assert.match(s.error, /Nouvel essai automatique/);
        const count = wires.length;
        now += delay - 1; s.refresh(); assert.equal(wires.length, count);
        now++;
    }
    s.refresh();
    assert.equal(new URLSearchParams(wires.at(-1).body).get('sync_token'), 'incremental');
    wires.at(-1).respond(200, {sync_token: 'recovered'});
    assert.equal(s.error, ''); assert.equal(s.syncFailures, 0); assert.equal(s.nextSyncRetry, 0);
});

test('Manual retry bypasses sync backoff, but respects server rate limits', () => {
    const {s, wires} = service();
    s.refresh(); wires[0].respond(0, '');
    s.refresh(true); assert.equal(wires.length, 2);
    wires[1].respond(429, {}, {'Retry-After': '120'});
    assert.equal(s.nextSyncRetry, s.retryAfter);
    s.refresh(true); assert.equal(wires.length, 2);
});

test('Timeout retries ignore late responses and account changes discard scheduled retries', () => {
    const {s, wires} = service();
    s.refresh(); s.requests[0].timeout();
    const scheduled = s.nextSyncRetry;
    assert.ok(scheduled > Date.now());
    wires[0].respond(200, {sync_token: 'late', items: [{id: 'late'}]});
    assert.equal(s.syncToken, '*'); assert.equal(s.nextSyncRetry, scheduled);
    s.applyToken('replacement');
    assert.equal(s.nextSyncRetry, 0); assert.equal(s.syncFailures, 0);
    assert.equal(wires[1].headers.Authorization, 'Bearer replacement');
});

test('Authorization failures do not schedule transient retries; malformed sync responses do', () => {
    const {s, wires} = service();
    s.refresh(); wires[0].respond(401, {});
    assert.equal(s.nextSyncRetry, 0); assert.doesNotMatch(s.error, /Nouvel essai automatique/);
    s.refresh(true); wires[1].respond(200, 'not json');
    assert.ok(s.nextSyncRetry > Date.now());
    s.refresh(true); wires[2].respond(200, {});
    assert.equal(s.syncFailures, 2);
});

test('Todoist opens task pages through the webapp launcher and closes panels', () => {
    const {s} = service();
    const launches = [];
    let closed = 0;
    s.Quickshell = {execDetached(args) { launches.push(Array.from(args)); }};
    s.widgets = [{close() { closed++; }}];
    s.openTodoist({id: 'task/with space?'});
    assert.deepEqual(launches, [['omarchy-launch-webapp', 'https://app.todoist.com/app/task/task%2Fwith%20space%3F']]);
    assert.equal(closed, 1);
    s.openTodoist({});
    assert.equal(launches.length, 1);
    assert.equal(closed, 1);
    s.openTodoist();
    assert.deepEqual(launches[1], ['omarchy-launch-webapp', 'https://app.todoist.com']);
    assert.equal(closed, 2);
});

test('Undo restores the last confirmed completion, retries with the same UUID, and clears on success', () => {
    const {s, wires} = service();
    s.lastCompletion = null;
    assert.equal(s.undoCompletion(), false);
    const task = {id: 'a', content: 'Task'};
    s.tasks = [task]; s.completeTask(task);
    assert.equal(s.lastCompletion, null);
    wires[0].respond(200, null);
    wires[1].respond(200, {sync_token: 'done', items: []});
    assert.equal(s.lastCompletion.task.id, 'a');
    s.undoCompletion();
    const command = commandsOf(wires[2])[0];
    assert.equal(command.type, 'item_uncomplete');
    wires[2].respond(200, {sync_token: 'failed', sync_status: {[command.uuid]: {error: 'Try again'}}});
    assert.equal(s.lastCompletion.task.id, 'a');
    s.undoCompletion(); assert.equal(commandsOf(wires[3])[0].uuid, command.uuid);
    wires[3].respond(200, {sync_token: 'restored', items: [task], sync_status: {[command.uuid]: 'ok'}});
    assert.equal(s.lastCompletion, null); assert.equal(s.tasks[0].id, 'a');
});
test('Undo of recurring completion restores the original due date and resets on account change', () => {
    const {s, wires} = service();
    const task = {id: 'repeat', due: {date: '2026-09-15', string: 'every day', is_recurring: true}};
    s.lastCompletion = {task, uuid: 'undo-repeat'};
    s.undoCompletion();
    const command = commandsOf(wires[0])[0];
    assert.equal(command.type, 'item_update_date_complete');
    assert.equal(command.args.is_forward, false);
    assert.equal(command.args.due.date, '2026-09-15');
    s.applyToken('other'); assert.equal(s.lastCompletion, null);
});

test('Undo pressed while completion is in flight waits for confirmation and does not reopen an older task', () => {
    const {s, wires} = service();
    s.lastCompletion = {task: {id: 'older'}, uuid: 'old'};
    s.tasks = [{id: 'new'}];
    s.completeTask(s.tasks[0]);
    assert.equal(s.undoCompletion(), true);
    assert.equal(wires.length, 1);
    wires[0].respond(200, null);
    const command = commandsOf(wires[1])[0];
    assert.equal(command.args.id, 'new');
    assert.equal(command.type, 'item_uncomplete');
    wires[1].respond(200, {sync_token: 'undo', sync_status: {[command.uuid]: 'ok'}, items: [{id: 'new'}]});
    assert.equal(s.lastCompletion, null);
    assert.equal(s.undoRequested, false);
});
test('Failed completion discards a queued undo and leaves the previous completion available', () => {
    const {s, wires} = service();
    s.lastCompletion = {task: {id: 'older'}, uuid: 'old'};
    s.completeTask({id: 'new'}); s.undoCompletion();
    wires[0].respond(500, {});
    assert.equal(s.undoRequested, false);
    assert.equal(s.completingTask, false);
    assert.equal(s.lastCompletion.task.id, 'older');
    assert.equal(wires.length, 1);
});

test('Due tasks are sent to the notifier once, with Complete and Snooze', () => {
    const {s} = service();
    const due = new Date(Date.now() - 60000);
    const local = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:00`;
    s.user = {id: 'me'};
    s.tasks = [{id: 't1', content: 'Call **Ana**', project_id: 'p', priority: 1, due: {date: local(due)}}];
    s.notifySettings = s.Notify.settings({notifications: {recap: false, deadlines: false}});
    s.checkNotifications(false);
    s.checkNotifications(false);
    assert.equal(s.sent.length, 1);
    assert.equal(s.sent[0].id, 'task:t1');
    assert.equal(s.sent[0].title, 'Call Ana');
    assert.deepEqual(s.sent[0].actions.map(a => a[0]), ['default', 'complete', 'snooze']);
});
test('The recap waits while you are away and is sent once a day', () => {
    const {s} = service();
    s.user = {id: 'me'};
    s.notifySettings = s.Notify.settings({notifications: {recapTime: '00:00'}});
    s.checkNotifications(true);
    assert.equal(s.sent.length, 0);
    s.checkNotifications(false);
    s.checkNotifications(false);
    assert.deepEqual(s.sent.map(r => [r.id, r.title, r.marker.startsWith('recap-')]), [['recap', 'Aucune tâche prévue aujourd’hui', true]]);
    s.notifyRecap(true);
    assert.equal(s.sent[1].marker, '');
});
test('Notification buttons complete, snooze, or open the panel', () => {
    const {s, wires} = service();
    s.tasks = [{id: 't1', content: 'Call', project_id: 'p', priority: 1}];
    s.answerNotification(JSON.stringify({account: '', version: s.Notify.version(s.tasks[0], s.user.id), id: 'task:t1', action: 'snooze'}));
    assert.ok(s.snoozed.t1 > Date.now() + 14 * 60000);
    s.answerNotification(JSON.stringify({account: '', version: s.Notify.version(s.tasks[0], s.user.id), id: 'task:t1', action: 'complete'}));
    assert.match(wires.at(-1).url, /\/tasks\/t1\/close$/);
    s.openPanel = () => { s.panelOpened = true; };
    s.answerNotification(JSON.stringify({account: '', id: 'recap', action: 'default'}));
    assert.equal(s.panelOpened, true);
    s.answerNotification('not json');
});
test('Notification settings are saved with the view preferences', () => {
    const {s} = service();
    assert.equal(s.setNotification('recapTime', '7:30'), true);
    assert.equal(s.preferences.notifications.recapTime, '07:30');
    assert.equal(s.setNotification('recapTime', 'later'), false);
    assert.equal(s.setNotification('unknown', true), false);
    assert.equal(s.setNotification('overdueHours', 2), true);
    assert.equal(s.Notify.settings(s.preferences).overdueHours, 2);
});
test('The bar mode is saved with the view preferences and rejects unknown modes', () => {
    const {s} = service();
    s.setBarMode('count');
    assert.equal(s.preferences.barTask, 'count');
    s.setBarMode('everything');
    assert.equal(s.preferences.barTask, 'count');
});
test('Toggling the panel opens it on the focused monitor, or closes every open one', () => {
    const {s} = service();
    const widget = name => ({opened: false, QsWindow: {window: {screen: {name}}}, open() { this.opened = true; }, close() { this.opened = false; }});
    s.widgets = [widget('DP-1'), widget('DP-2')];
    s.Hyprland = {focusedMonitor: {name: 'DP-2'}};
    s.togglePanel();
    assert.deepEqual(s.widgets.map(w => w.opened), [false, true]);
    s.togglePanel();
    assert.deepEqual(s.widgets.map(w => w.opened), [false, false]);
});
test('Quick Add from a command closes the panel and opens the overlay', () => {
    const {s} = service();
    const panel = {opened: true, close() { this.opened = false; }};
    s.widgets = [panel];
    s.manifest = {id: 'crmne.todoist'};
    s.shell = {summon(id, payload) { s.summoned = [id, payload]; }};
    s.quickAdd();
    assert.equal(panel.opened, false);
    assert.deepEqual(s.summoned, ['crmne.todoist', '{}']);
});

test('Old notification actions cannot touch a new occurrence or edited task', () => {
    const {s, wires} = service();
    s.user = {id: 'me'};
    const original = {id: 't', updated_at: 'v1', due: {date: '2026-12-14', is_recurring: true}};
    s.notifyTask({task: original, key: 't@1'}, Date.now());
    for (const change of [{due: {date: '2026-12-15'}}, {updated_at: 'v2'}]) {
        s.tasks = [{...original, ...change}];
        for (const action of ['complete', 'snooze'])
            s.answerNotification(JSON.stringify({...s.sent[0], receipt: undefined, action}));
    }
    assert.equal(wires.length, 0);
    assert.equal(s.snoozed.t, undefined);
});

test('Snooze survives downtime and negative receipts until confirmed delivery', () => {
    const {s} = service();
    s.tasks = [{id: 't', content: 'Task'}];
    s.snoozed.t = Date.now() - 100;
    s.notifier.running = false;
    s.checkNotifications(true);
    assert.equal(s.sent.length, 0);
    s.notifier.running = true;
    s.checkNotifications(true);
    s.checkNotifications(true);
    assert.equal(s.sent.length, 1);
    const reply = (i, delivered) => s.answerNotification(JSON.stringify({...s.sent[i], delivered}));
    reply(0, false);
    assert.ok(s.snoozed.t);
    s.checkNotifications(true);
    assert.equal(s.sent.length, 2);
    reply(0, true);
    assert.ok(s.snoozed.t);
    reply(1, true);
    assert.equal(s.snoozed.t, undefined);
    s.checkNotifications(true);
    assert.equal(s.sent.length, 2);
});

test('Changing credentials clears notification state and ignores old replies', () => {
    const {s} = service();
    s.user = {id: 'first'};
    s.snoozed.t = Date.now();
    s.shownAlerts.recap = Date.now();
    s.notifyRecap();
    s.applyToken('another');
    s.user = {id: 'second'};
    s.answerNotification(JSON.stringify({...s.sent[0], delivered: true}));
    for (const state of [s.snoozed, s.shownAlerts, s.pendingAlerts]) assert.deepEqual(Object.keys(state), []);
});

test('Empty incremental responses preserve collection identity, full sync clears old data', () => {
    const {s} = service();
    const keys = ['tasks', 'projects', 'sections', 'labels', 'collaborators', 'reminders', 'completedInfo'];
    const old = keys.map(key => s[key] = [{id: 'a'}]);
    s.ingest({sync_token: 'next', items: [], day_orders: {}, reminders: [], completed_info: []});
    keys.forEach((key, i) => assert.equal(s[key], old[i]));
    assert.equal(s.syncToken, 'next');
    s.ingest({sync_token: 'ordered', day_orders: {a: 1}});
    const ordered = s.tasks;
    assert.equal(ordered[0].day_order, 1);
    s.ingest({sync_token: 'same', day_orders: {a: 1}});
    assert.equal(s.tasks, ordered);
    s.ingest({sync_token: 'full', full_sync: true});
    keys.forEach(key => assert.equal(s[key].length, 0));
});

test('Oversized sync stops automatic attempts until a manual refresh succeeds', () => {
    const {s, wires} = service();
    s.refresh();
    wires[0].callback({tooLarge: true});
    assert.equal(s.nextSyncRetry, 0);
    s.refresh();
    assert.equal(wires.length, 1);
    s.refresh(true);
    wires[1].respond(200, {sync_token: 'ok'});
    s.refresh();
    assert.equal(wires.length, 3);
});

test('Only one periodic sync wakes the service and the clock only updates labels', () => {
    const source = fs.readFileSync('Service.qml', 'utf8');
    assert.doesNotMatch(source, /onDateChanged:.*refresh/);
    assert.equal(source.match(/repeat: true; onTriggered: root.refresh\(\)/g)?.length, 1);
});
