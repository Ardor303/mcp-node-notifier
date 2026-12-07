import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { notificationPolicy, WindowsNotificationState } from '../src/windows-notification-state.js';

function fixture() {
  const children = [], jobs = new Set(), calls = [];
  const clock = {
    setTimeout: (callback, ms) => { const job = { callback, ms }; jobs.add(job); return job; },
    clearTimeout: job => jobs.delete(job)
  };
  const monitor = new WindowsNotificationState({ appId: 'Snore.DesktopToasts.0.9.1', pipeName: 'test-pipe', clock, log() {}, launch: (...args) => {
    calls.push(args);
    const child = new EventEmitter();
    Object.assign(child, { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), killed: false });
    child.kill = () => { child.killed = true; };
    children.push(child);
    return child;
  } });
  const send = (value, child = children.at(-1)) => child.stdout.write(JSON.stringify(value) + '\n');
  const tick = ms => {
    for (const job of [...jobs]) if (job.ms === ms && jobs.delete(job)) job.callback();
  };
  return { monitor, children, jobs, calls, send, tick };
}

test('Windows notification policies distinguish quiet modes, disabled notifications and unavailable APIs', () => {
  assert.deepEqual(notificationPolicy({ mode: 0, setting: 0 }), { paused: false, customAudio: true, reason: null });
  for (const mode of [1, 2]) assert.equal(notificationPolicy({ mode, setting: 0 }).reason, 'do-not-disturb');
  for (const setting of [1, 2, 3, 4]) assert.equal(notificationPolicy({ mode: 0, setting }).reason, 'notifications-disabled');
  for (const status of [{}, { mode: null, setting: 0 }, { mode: 0, setting: null }, { mode: 0, setting: 0, error: 'API failure' }]) {
    assert.deepEqual(notificationPolicy(status), { paused: false, customAudio: false, reason: 'windows-state-unavailable' });
  }
});

test('one hidden helper serves reads and emits changes while heartbeats keep it alive', async () => {
  const f = fixture();
  const events = [];
  f.monitor.on('change', state => events.push(state));
  const first = f.monitor.read(), second = f.monitor.read();
  assert.equal(f.children.length, 1);
  assert.equal(f.calls[0][2].windowsHide, true);
  assert.equal(f.calls[0][1].at(-3), 'Snore.DesktopToasts.0.9.1');
  assert.equal(f.calls[0][1].at(-1), 'test-pipe');
  f.send({ mode: 0, setting: 0 });
  assert.equal((await first).customAudio, true);
  assert.deepEqual(await first, await second);
  f.send({ mode: 0, setting: 0 });
  assert.equal(events.length, 1);
  assert.equal(f.jobs.size, 1);
  f.send({ mode: 1, setting: 0 });
  assert.equal((await f.monitor.read()).paused, true);
  f.monitor.close();
  assert.equal(f.children[0].killed, true);
  assert.equal(f.children[0].stdin.writableEnded, true);
  assert.equal(f.jobs.size, 0);
});

test('history checks wait for fresh samples and reject unavailable or malformed history', async () => {
  const f = fixture();
  const ready = f.monitor.read();
  f.send({ mode: 0, setting: 0, notifications: [{ id: 'old', buttons: ['Seen'] }] });
  await ready;
  const present = f.monitor.notifications();
  await new Promise(setImmediate);
  f.send({ mode: 0, setting: 0, notifications: [{ id: 'new', buttons: ['Seen'] }] });
  assert.deepEqual(await present, [{ id: 'new', buttons: ['Seen'] }]);
  for (const status of [{ historyError: 'Unavailable' }, { notifications: [{ id: 2, buttons: [] }] }, { notifications: null }]) {
    const pending = assert.rejects(f.monitor.notifications(), /history is unavailable/);
    await new Promise(setImmediate);
    f.send({ mode: 0, setting: 0, ...status });
    await pending;
  }
  f.monitor.close();
  assert.equal(f.jobs.size, 0);
});

test('history timeouts, helper failures and shutdown settle pending checks without leaked listeners', async () => {
  for (const end of ['timeout', 'failure', 'close']) {
    const f = fixture();
    const ready = f.monitor.read();
    f.send({ mode: 0, setting: 0, notifications: [] });
    await ready;
    const pending = assert.rejects(f.monitor.notifications(), /history (timed out|is unavailable)/);
    await new Promise(setImmediate);
    if (end === 'timeout') f.tick(2500);
    else if (end === 'failure') f.children[0].emit('exit', 1);
    else f.monitor.close();
    await pending;
    assert.equal(f.monitor.listenerCount('snapshot'), 0);
    f.monitor.close();
    assert.equal(f.jobs.size, 0);
  }
});

test('helper failure preserves an active pause and reconnects without accepting stale output', async () => {
  const f = fixture();
  const ready = f.monitor.read();
  f.send({ mode: 2, setting: 0 });
  await ready;
  const old = f.children[0];
  old.emit('exit', 1);
  assert.equal((await f.monitor.read()).paused, true);
  assert.equal((await f.monitor.read()).reason, 'windows-state-unavailable');
  f.tick(5000);
  assert.equal(f.children.length, 2);
  f.send({ mode: 0, setting: 0 }, old);
  old.emit('error', new Error('Late error'));
  assert.equal((await f.monitor.read()).paused, true);
  f.send({ mode: 0, setting: 0 });
  assert.equal((await f.monitor.read()).paused, false);
  f.monitor.close();
  assert.equal(f.jobs.size, 0);
});

test('startup timeout and malformed output resolve safely without leaving retry timers after close', async () => {
  const f = fixture();
  const ready = f.monitor.read();
  f.tick(10000);
  assert.equal((await ready).customAudio, false);
  assert.equal(f.children[0].killed, true);
  f.tick(5000);
  f.children[1].stdout.write('not json\n');
  assert.equal(f.children[1].killed, true);
  f.monitor.close();
  assert.equal(f.jobs.size, 0);
});
