import test from 'node:test';
import assert from 'node:assert/strict';
import { NotificationManager } from '../src/manager.js';

function fixture(initialPolicy) {
  const jobs = new Set();
  const shown = [];
  const played = [];
  const stopped = [];
  const present = new Set();
  let removedListener;
  const config = { profile: async name => ({ profile: name, kind: name, title: 'Title', icon: null, template: null, acknowledgeLabel: 'Seen', repeatMinutes: 5, repeatMode: 'both', audio: { file: '/sound.wav', volume: 50, maxSeconds: 4 } }) };
  const desktop = {
    show: async (options, ack) => { shown.push({ ...options, ack }); present.add(options.id); },
    isPresent: async id => present.has(id), dismiss: id => present.delete(id), close: async () => {},
    onNotificationRemoved: listener => { removedListener = listener; return () => { removedListener = null; }; }
  };
  let policy = initialPolicy, policyListener;
  if (initialPolicy) {
    desktop.getNotificationPolicy = async () => policy;
    desktop.onNotificationPolicyChange = listener => { policyListener = listener; return () => { policyListener = null; }; };
  }
  const audio = { play: async id => { played.push(id); }, stop: id => stopped.push(id), close() {} };
  const clock = { setTimeout: callback => { const job = { callback }; jobs.add(job); return job; }, clearTimeout: job => jobs.delete(job) };
  const manager = new NotificationManager({ config, desktop, audio, clock, log() {} });
  const tick = async () => { const pending = [...jobs]; jobs.clear(); for (const job of pending) await job.callback(); };
  const changePolicy = next => { policy = next; policyListener?.(next); };
  const settle = async () => { await Promise.all([...manager.entries.values()].map(entry => entry.delivery)); await Promise.resolve(); };
  const remove = id => { present.delete(id); removedListener?.(id); };
  return { manager, jobs, shown, played, stopped, present, remove, config, desktop, tick, changePolicy, settle };
}

test('acknowledgement stops exactly one reminder, its audio and future repetitions', async () => {
  const f = fixture();
  const a = await f.manager.notify({ kind: 'waiting', message: 'Question A', task_id: 'chat-a' });
  const b = await f.manager.notify({ kind: 'waiting', message: 'Question B', task_id: 'chat-b' });
  await f.tick();
  assert.equal(f.shown.length, 4);
  f.shown[0].ack();
  assert.equal(f.manager.list().find(n => n.id === a.id).status, 'acknowledged');
  assert.ok(f.stopped.includes(a.id));
  await f.tick();
  assert.equal(f.shown.length, 5);
  assert.equal(f.shown.at(-1).id, b.id);
  f.manager.acknowledge(a.id); // Idempotent.
  assert.equal(f.jobs.size, 1);
  await f.manager.close();
  assert.equal(f.jobs.size, 0);
});

test('new waiting replaces the same task; info preserves it; completion resolves it', async () => {
  const f = fixture();
  const first = await f.manager.notify({ kind: 'waiting', message: 'One', task_id: 'task' });
  const second = await f.manager.notify({ kind: 'waiting', message: 'Two', task_id: 'task' });
  assert.equal(f.manager.list().find(n => n.id === first.id).status, 'superseded');
  assert.equal(f.jobs.size, 1);
  await f.manager.notify({ kind: 'info', message: 'Milestone', task_id: 'task' });
  assert.equal(f.manager.list().find(n => n.id === second.id).status, 'active');
  await f.manager.notify({ kind: 'success', message: 'Done', task_id: 'task' });
  assert.equal(f.jobs.size, 0);
  assert.equal(f.manager.list().find(n => n.id === second.id).status, 'superseded');
});

test('sound-only reminders retain the original button without making more toasts', async () => {
  const f = fixture();
  await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task', repeat_mode: 'sound' });
  await f.tick();
  assert.equal(f.shown.length, 1);
  assert.equal(f.played.length, 2);
  f.shown[0].ack();
  await f.tick();
  assert.equal(f.played.length, 2);
});

test('silent requests never play custom or native sound', async () => {
  const f = fixture();
  await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task', sound: false });
  await f.tick();
  assert.equal(f.played.length, 0);
  assert.ok(f.shown.every(n => n.sound === false));
});

test('acknowledging during an asynchronous repeat does not play audio or rearm the timer', async () => {
  const f = fixture();
  const reminder = await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task' });
  let resume;
  f.config.profile = () => new Promise(resolve => { resume = resolve; });
  const ticking = f.tick();
  f.manager.acknowledge(reminder.id);
  resume({});
  await ticking;
  assert.equal(f.jobs.size, 0);
  assert.equal(f.played.length, 1);
});

test('delivery errors stay visible and can be acknowledged', async () => {
  const f = fixture();
  f.desktop.show = async () => { throw new Error('Desktop unavailable'); };
  const result = await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task' });
  assert.equal(result.last_error, 'Desktop unavailable');
  assert.equal(result.deliveries, 0);
  assert.equal(f.played.length, 0);
  assert.equal(f.jobs.size, 1);
  f.manager.acknowledge(result.id);
  assert.equal(f.jobs.size, 0);
});

test('a removed sound-only reminder is restored before audio and the new button stops it', async () => {
  const f = fixture();
  const first = await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task', repeat_mode: 'sound' });
  // Simulate clearing Notification Center without a dismissal callback.
  f.present.delete(first.id);
  const show = f.desktop.show;
  f.desktop.show = async (...args) => { assert.equal(f.played.length, 1); await show(...args); };
  await f.tick();
  assert.equal(f.shown.length, 2);
  assert.equal(f.shown[1].acknowledge, true);
  assert.equal(f.played.length, 2);
  f.shown[1].ack();
  await f.tick();
  assert.equal(f.jobs.size, 0);
  assert.equal(f.played.length, 2);
});

test('removing a notification stops current audio and restores it only at the next repeat', async () => {
  const f = fixture();
  const first = await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task', repeat_mode: 'sound' });
  const stopCount = f.stopped.length;
  f.remove(first.id);
  assert.equal(f.stopped.length, stopCount + 1);
  assert.equal(f.stopped.at(-1), first.id);
  assert.equal(f.shown.length, 1);
  await f.tick();
  assert.equal(f.shown.length, 2);
  assert.equal(f.played.length, 2);
  f.manager.acknowledge(first.id);
  f.remove(first.id);
  await f.tick();
  assert.equal(f.shown.length, 2);
});

test('callback-only delivery failures never start audio, including sound-only retries', async () => {
  const f = fixture();
  const show = f.desktop.show;
  f.desktop.show = async (options, ack, onError) => { onError(new Error('Native delivery failed')); };
  const result = await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task', repeat_mode: 'sound' });
  assert.equal(result.deliveries, 0);
  assert.match(result.last_error, /Native delivery failed/);
  assert.equal(f.played.length, 0);
  await f.tick();
  assert.equal(f.played.length, 0);
  f.desktop.show = show;
  await f.tick();
  assert.equal(f.shown.length, 1);
  assert.equal(f.played.length, 1);
  assert.equal(f.manager.list()[0].last_error, null);
  await f.manager.close();
});

test('late native errors stop current audio and force a new toast on the next repeat', async () => {
  const f = fixture();
  const show = f.desktop.show;
  let fail;
  f.desktop.show = async (options, ack, onError) => { fail = onError; await show(options, ack); };
  const result = await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task', repeat_mode: 'sound' });
  fail(new Error('Native failure after confirmation'));
  assert.equal(f.stopped.at(-1), result.id);
  assert.match(f.manager.list()[0].last_error, /Native failure/);
  await f.tick();
  assert.equal(f.shown.length, 2);
  assert.equal(f.played.length, 2);
  await f.manager.close();
});

test('unavailable notification history silences a repeat and retries delivery next time', async () => {
  const f = fixture();
  await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task', repeat_mode: 'sound' });
  f.desktop.isPresent = async () => { throw new Error('Notification history unavailable'); };
  await f.tick();
  assert.equal(f.played.length, 1);
  assert.equal(f.shown.length, 1);
  assert.match(f.manager.list()[0].last_error, /history unavailable/);
  await f.tick();
  assert.equal(f.shown.length, 2);
  assert.equal(f.played.length, 2);
  await f.manager.close();
});

test('acknowledging during a presence check prevents recreation and audio', async () => {
  const f = fixture();
  const first = await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task', repeat_mode: 'sound' });
  f.desktop.isPresent = async () => { f.manager.acknowledge(first.id); return false; };
  await f.tick();
  assert.equal(f.shown.length, 1);
  assert.equal(f.played.length, 1);
  assert.equal(f.jobs.size, 0);
});

test('platforms without a presence check refresh sound-only reminders before playing', async () => {
  const f = fixture();
  delete f.desktop.isPresent;
  await f.manager.notify({ kind: 'waiting', message: 'Question', task_id: 'task', repeat_mode: 'sound' });
  await f.tick();
  assert.equal(f.shown.length, 2);
  assert.equal(f.played.length, 2);
  await f.manager.close();
});

test('invalid intervals and missing task identity never start a timer', async () => {
  const f = fixture();
  for (const input of [
    { kind: 'waiting', message: 'Question' },
    { kind: 'waiting', message: 'Question', task_id: 'x', repeat_minutes: 0.001 },
    { kind: 'success', message: 'Done', repeat_minutes: 1 },
    { kind: 'waiting', message: 'Question', task_id: 'x', sound: false, repeat_mode: 'sound' }
  ]) await assert.rejects(f.manager.notify(input));
  assert.equal(f.jobs.size, 0);
});

test('custom profiles retain waiting behavior and custom completion resolves the same task', async () => {
  const f = fixture();
  const base = f.config.profile;
  const requests = [];
  f.config.profile = async name => {
    requests.push(name);
    const kind = name === 'customNotify' ? 'waiting' : 'success';
    return { ...await base(kind), profile: name, title: name };
  };
  await assert.rejects(f.manager.notify({ profile: 'customNotify', message: 'Question' }), /task_id/);
  const waiting = await f.manager.notify({ profile: 'customNotify', task_id: 'task', message: 'Question' });
  assert.equal(waiting.kind, 'waiting');
  assert.equal(waiting.profile, 'customNotify');
  assert.equal(f.shown[0].title, 'customNotify');
  assert.equal(f.shown[0].acknowledge, true);
  await f.tick();
  assert.equal(requests.at(-1), 'customNotify');
  assert.equal(f.shown.length, 2);
  await assert.rejects(f.manager.notify({ kind: 'success', profile: 'customNotify', task_id: 'task', message: 'Mismatch' }), /has kind=waiting/);
  assert.equal(f.manager.list()[0].status, 'active');
  assert.equal(f.jobs.size, 1);
  const done = await f.manager.notify({ profile: 'customDone', task_id: 'task', message: 'Done' });
  assert.equal(done.kind, 'success');
  assert.equal(f.manager.list()[0].status, 'superseded');
  assert.equal(f.jobs.size, 0);
  await f.manager.close();
});

test('changing a profile kind cannot silently change an active reminder', async () => {
  const f = fixture();
  const base = await f.config.profile('waiting');
  f.config.profile = async () => ({ ...base, profile: 'customNotify' });
  const result = await f.manager.notify({ profile: 'customNotify', task_id: 'task', message: 'Question' });
  f.config.profile = async () => ({ ...base, profile: 'customNotify', kind: 'info' });
  await f.tick();
  assert.equal(f.shown.length, 1);
  assert.equal(f.played.length, 1);
  assert.match(f.manager.list()[0].last_error, /profile kind changed/);
  f.manager.acknowledge(result.id);
  assert.equal(f.jobs.size, 0);
});

const available = { paused: false, customAudio: true, reason: null };
const quiet = { paused: true, customAudio: false, reason: 'do-not-disturb' };

test('Do Not Disturb stops audio and timers, then restores the button for every repeat mode', async () => {
  for (const repeat_mode of ['sound', 'both', 'notification']) {
    const f = fixture(available);
    const first = await f.manager.notify({ kind: 'waiting', task_id: 'task', message: 'Question', repeat_mode });
    f.changePolicy(quiet);
    assert.ok(f.stopped.includes(first.id));
    assert.equal(f.jobs.size, 0);
    assert.equal(f.manager.list()[0].paused, true);
    assert.equal(f.manager.list()[0].repeating, false);
    assert.equal(f.manager.list()[0].pause_reason, 'do-not-disturb');
    await f.tick();
    assert.equal(f.shown.length, 1);
    assert.equal(f.played.length, 1);
    f.changePolicy(available);
    await f.settle();
    assert.equal(f.shown.length, 2);
    assert.equal(f.shown[1].acknowledge, true);
    assert.equal(f.played.length, repeat_mode === 'notification' ? 1 : 2);
    assert.equal(f.jobs.size, 1);
    assert.equal(f.manager.list()[0].paused, false);
    f.shown[1].ack();
    await f.tick();
    assert.equal(f.shown.length, 2);
    assert.equal(f.jobs.size, 0);
    await f.manager.close();
  }
});

test('a waiting notification created during quiet time is deferred, even with repeats disabled', async () => {
  const f = fixture(quiet);
  const result = await f.manager.notify({ kind: 'waiting', task_id: 'task', message: 'Question', repeat_minutes: 0, repeat_mode: 'notification' });
  assert.equal(result.paused, true);
  assert.equal(result.deliveries, 0);
  assert.equal(result.last_error, null);
  assert.equal(f.shown.length, 0);
  assert.equal(f.played.length, 0);
  f.changePolicy(available);
  await f.settle();
  assert.equal(f.shown.length, 1);
  assert.equal(f.jobs.size, 0);
  assert.equal(f.played.length, 1);
  f.shown[0].ack();
  await f.manager.close();
});

test('acknowledging or completing a paused task prevents its resurrection', async () => {
  const f = fixture(available);
  const a = await f.manager.notify({ kind: 'waiting', task_id: 'a', message: 'A' });
  const b = await f.manager.notify({ kind: 'waiting', task_id: 'b', message: 'B' });
  await f.manager.notify({ kind: 'waiting', task_id: 'c', message: 'C' });
  f.changePolicy(quiet);
  f.manager.acknowledge(a.id);
  const completion = await f.manager.notify({ kind: 'success', task_id: 'b', message: 'Done' });
  assert.equal(completion.status, 'sent');
  assert.equal(f.shown.at(-1).sound, false);
  assert.equal(f.manager.list().find(n => n.id === b.id).status, 'superseded');
  f.changePolicy(available);
  await f.settle();
  assert.equal(f.shown.length, 5);
  assert.equal(f.manager.list().find(n => n.task_id === 'c').deliveries, 2);
  assert.equal(f.jobs.size, 1);
  await f.manager.close();
  f.changePolicy(quiet);
  f.changePolicy(available);
  await f.settle();
  assert.equal(f.shown.length, 5);
  assert.equal(f.jobs.size, 0);
});

test('rapid quiet-mode changes during toast delivery cannot start old audio or duplicate reminders', async () => {
  const f = fixture(available);
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const showing = new Promise(resolve => { started = resolve; });
  const originalShow = f.desktop.show;
  f.desktop.show = async (...args) => {
    await originalShow(...args);
    if (f.shown.length === 1) { started(); await gate; }
  };
  const notifying = f.manager.notify({ kind: 'waiting', task_id: 'task', message: 'Question', repeat_mode: 'sound' });
  await showing;
  f.changePolicy(quiet);
  f.changePolicy(available);
  f.changePolicy(quiet);
  f.changePolicy(available);
  release();
  await notifying;
  await f.settle();
  assert.equal(f.shown.length, 2);
  assert.equal(f.played.length, 1);
  assert.equal(f.jobs.size, 1);
  await f.manager.close();
});

test('unavailable Windows status uses native sound and keeps sound-only reminders quittable', async () => {
  const f = fixture({ paused: false, customAudio: false, reason: 'windows-state-unavailable' });
  await f.manager.notify({ kind: 'waiting', task_id: 'task', message: 'Question', repeat_mode: 'sound' });
  await f.tick();
  assert.equal(f.played.length, 0);
  assert.equal(f.shown.length, 2);
  assert.ok(f.shown.every(n => n.sound && n.acknowledge));
  await f.manager.close();
});

test('globally disabled notifications defer waiting and suppress one-shot messages without audio', async () => {
  const f = fixture({ paused: true, customAudio: false, reason: 'notifications-disabled' });
  const waiting = await f.manager.notify({ kind: 'waiting', task_id: 'task', message: 'Question' });
  const info = await f.manager.notify({ kind: 'info', message: 'Milestone' });
  assert.equal(waiting.paused, true);
  assert.equal(info.status, 'suppressed');
  assert.equal(info.pause_reason, 'notifications-disabled');
  assert.equal(f.shown.length, 0);
  assert.equal(f.played.length, 0);
  f.changePolicy(available);
  await f.settle();
  assert.equal(f.shown.length, 1);
  assert.equal(f.manager.list().find(n => n.id === info.id).deliveries, 0);
  await f.manager.close();
});
