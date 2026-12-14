const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Model = vm.createContext({ Fr: require("../i18n/Fr.js"), Date });
vm.runInContext(fs.readFileSync('Model.js', 'utf8').replace(/^\.import.*$/gm, ''), Model);
const N = vm.createContext({ Fr: require("../i18n/Fr.js"), Model, Date });
vm.runInContext(fs.readFileSync('ui/NotifyModel.js', 'utf8').replace(/^\.import.*$/gm, ''), N);
const plain = value => JSON.parse(JSON.stringify(value));
const at = (h, m = 0, day = 21) => new Date(2026, 9, day, h, m).getTime();
const task = (id, props = {}) => ({ id, content: id, project_id: 'work', priority: 1, ...props });
const timed = (id, h, m = 0, props = {}) => task(id, { due: { date: `2026-10-21T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00` }, ...props });
const defaults = N.settings({});
const keys = alerts => plain(alerts.map(a => [a.task.id, a.kind]));

test('Settings fall back to defaults and reject invalid values', () => {
    assert.deepEqual(plain(defaults), { enabled: true, recap: true, recapTime: '08:00', atDueTime: true, deadlines: true, overdueHours: 0 });
    assert.deepEqual(plain(N.settings({ notifications: { recapTime: '7:5', overdueHours: 3, recap: false } })), { ...plain(defaults), recap: false });
    assert.equal(N.settings({ notifications: { recapTime: '7:30' } }).recapTime, '07:30');
    assert.equal(N.normalClock('24:00'), '');
});

test('Reminders, due times and their shared moment are announced once each', () => {
    const tasks = [timed('standup', 9, 30), timed('call', 9, 45)];
    const reminders = [{ id: 'r1', item_id: 'standup', type: 'relative', minute_offset: 15 }, { id: 'r2', item_id: 'call', type: 'relative', minute_offset: 0, is_urgent: true }];
    assert.deepEqual(keys(N.taskAlerts(tasks, reminders, 'me', defaults, at(9, 15), 0, {}, {})), [['standup', 'reminder']]);
    assert.deepEqual(keys(N.taskAlerts(tasks, reminders, 'me', defaults, at(9, 30), 0, { ['standup@' + at(9, 15)]: at(9, 15) }, {})), [['standup', 'due']]);
    const call = N.taskAlerts(tasks, reminders, 'me', defaults, at(9, 46), 0, {}, {}).filter(a => a.task.id === 'call');
    assert.deepEqual(plain(call.map(a => [a.kind, a.urgent])), [['reminder', true]]);
});

test('Absolute reminders fire at their own time; location reminders and other people are skipped', () => {
    const tasks = [task('a'), task('b', { responsible_uid: 'other' }), task('done', { checked: true })];
    const reminders = [
        { item_id: 'a', type: 'absolute', due: { date: '2026-10-21T08:00:00' } },
        { item_id: 'a', type: 'location', name: 'Office' },
        { item_id: 'a', type: 'absolute', due: { date: '2026-10-21T08:00:00' }, notify_uid: 'other' },
        { item_id: 'b', type: 'absolute', due: { date: '2026-10-21T08:00:00' } },
        { item_id: 'done', type: 'absolute', due: { date: '2026-10-21T08:00:00' } }
    ];
    assert.deepEqual(keys(N.taskAlerts(tasks, reminders, 'me', defaults, at(8, 1), 0, {}, {})), [['a', 'reminder']]);
});

test('Nothing older than the grace period or the start of the shell is replayed', () => {
    const tasks = [timed('early', 9), timed('late', 10)];
    assert.deepEqual(keys(N.taskAlerts(tasks, [], 'me', defaults, at(10, 5), 0, {}, {})), [['late', 'due']]);
    assert.deepEqual(keys(N.taskAlerts(tasks, [], 'me', defaults, at(10, 5), at(10, 1), {}, {})), []);
    const shown = { ['late@' + at(10)]: at(10) };
    assert.deepEqual(keys(N.taskAlerts(tasks, [], 'me', defaults, at(10, 5), 0, shown, {})), []);
});

test('At-time notifications can be switched off, and snoozed tasks come back', () => {
    const tasks = [timed('a', 10)];
    assert.deepEqual(keys(N.taskAlerts(tasks, [], 'me', { ...defaults, atDueTime: false }, at(10), 0, {}, {})), []);
    assert.deepEqual(keys(N.taskAlerts(tasks, [], 'me', { ...defaults, atDueTime: false }, at(10, 15), 0, {}, { a: at(10, 15) })), [['a', 'snooze']]);
});

test('Overdue reminders repeat at the chosen interval only on the task’s day', () => {
    const options = { ...defaults, overdueHours: 2 };
    const tasks = [timed('a', 9), task('yesterday', { due: { date: '2026-10-20T09:00:00' } })];
    assert.deepEqual(keys(N.taskAlerts(tasks, [], 'me', options, at(10, 59), 0, {}, {})), []);
    const nag = N.taskAlerts(tasks, [], 'me', options, at(11, 3), 0, {}, {});
    assert.deepEqual(plain(nag.map(a => [a.key, a.kind])), [['a@' + at(11), 'overdue']]);
    assert.deepEqual(keys(N.taskAlerts(tasks, [], 'me', defaults, at(11, 3), 0, {}, {})), []);
});

test('The recap lists today in Smart order, then deadlines within three days', () => {
    const now = new Date(at(8));
    const tasks = [
        task('Write notes', { due: { date: '2026-10-21' }, priority: 4 }),
        timed('Standup', 9, 30),
        task('Old thing', { due: { date: '2026-10-19' } }),
        task('Ship beta', { deadline: { date: '2026-10-23' } }),
        task('Far away', { deadline: { date: '2026-10-30' } }),
        task('Someone else', { due: { date: '2026-10-21' }, responsible_uid: 'other' })
    ];
    const summary = N.recap(tasks, [], 'me', now);
    assert.equal(summary.title, '3 tâches aujourd’hui, 1 en retard');
    assert.deepEqual(summary.body.split('\n'), ['En retard  Old thing', '09:30  Standup', 'Write notes', 'Date limite Vendredi : Ship beta']);
    assert.equal(N.recap([], [], 'me', now).title, 'Aucune tâche prévue aujourd’hui');
});

test('Deadline warnings cover today and tomorrow, urgent on the day', () => {
    const tasks = [task('now', { deadline: { date: '2026-10-21' } }), task('next', { deadline: { date: '2026-10-22' } }), task('later', { deadline: { date: '2026-10-23' } })];
    assert.deepEqual(plain(N.deadlineAlerts(tasks, 'me', new Date(at(8))).map(a => [a.task.id, a.urgent])), [['now', true], ['next', false]]);
    assert.equal(N.recapDue(defaults, new Date(at(7, 59))), false);
    assert.equal(N.recapDue(defaults, new Date(at(8))), true);
});

test('Task notifications lead with how soon the task is', () => {
    const alert = { task: timed('a', 10, 0, { duration: { amount: 30, unit: 'minute' } }), kind: 'reminder' };
    assert.equal(N.lead(alert, at(9, 45)), 'Dans 15 min · 10:00–10:30');
    assert.equal(N.lead(alert, at(10)), 'Maintenant · 10:00–10:30');
    assert.equal(N.lead(alert, at(11)), 'En retard depuis 10:00');
    assert.equal(N.taskBody({ ...alert, kind: 'deadline', today: true }, at(8), 'Work'), 'Date limite aujourd’hui\nWork');
});

test('Next wakeup follows reminders, snoozes, recap and the one-minute fallback', () => {
    const now = at(7, 59) + 45000;
    const tasks = [timed('a', 8)];
    const next = (reminders, snoozed, idle) => N.plan(tasks, reminders, 'me', {...defaults, atDueTime: false},
        now, 0, {}, snoozed, idle).next - now;
    assert.equal(next([], {}, true), 60000);
    assert.equal(next([], {}, false), 15000);
    assert.equal(next([], {a: now + 1000}, false), 1000);
    assert.equal(next([{item_id: 'a', due: {date: '2026-10-21T07:59:52'}}], {}, false), 7000);
});
