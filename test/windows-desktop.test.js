import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { WindowsDesktop } from '../src/desktop.js';

const options = { id: 'one', title: 'Question', message: 'Please answer', acknowledge: true, label: "Hab's mitbekommen", sound: false };
const flush = () => new Promise(setImmediate);

function fixture(t) {
  const pending = [], launches = [], errors = [], removed = [];
  const state = new EventEmitter();
  state.notifications = () => new Promise((resolve, reject) => pending.push({ resolve, reject }));
  state.close = () => { for (const p of pending.splice(0)) p.reject(new Error('Closed')); };
  const desktop = new WindowsDesktop({ notificationState: state, launch: (command, args, settings) => {
    const child = new EventEmitter();
    child.kill = () => {};
    child.unref = () => {};
    launches.push({ command, args, settings, child });
    queueMicrotask(() => child.emit('spawn'));
    return child;
  } });
  // Exercise native delivery bookkeeping without opening a real pipe or toast.
  desktop.start = async () => {};
  desktop.onNotificationRemoved(id => removed.push(id));
  t.after(() => desktop.close());
  const current = () => ({ id: String(desktop.entries.get('one').nativeId), buttons: [options.label] });
  const sample = notifications => {
    assert.ok(pending.length, 'a fresh history sample was requested');
    state.emit('snapshot', { notifications });
    pending.shift().resolve(notifications);
  };
  return { desktop, state, pending, launches, errors, removed, current, sample,
    show: (ack = () => {}) => desktop.show(options, ack, error => errors.push(error.message)) };
}

test('Windows waits for the exact toast and acknowledgement button, not just process startup', async t => {
  const f = fixture(t);
  let delivered = false;
  const showing = f.show().then(() => { delivered = true; });
  await flush();
  assert.equal(delivered, false);
  assert.equal(f.launches[0].settings.windowsHide, true);
  f.sample([{ ...f.current(), buttons: [] }]);
  await flush();
  assert.equal(delivered, false);
  f.sample([{ id: 'another-toast', buttons: [options.label] }]);
  await flush();
  assert.equal(delivered, false);
  f.sample([f.current()]);
  await showing;
  assert.equal(delivered, true);
  assert.equal(f.errors.length, 0);

  const checking = f.desktop.isPresent('one');
  f.sample([]);
  assert.equal(await checking, false);
  assert.deepEqual(f.removed, ['one']);
});

test('an older toast cannot confirm a replacement and stale native failures are ignored', async t => {
  const f = fixture(t);
  const first = f.show();
  await flush();
  const old = f.current();
  f.sample([old]);
  await first;
  let delivered = false;
  const second = f.show().then(() => { delivered = true; });
  await flush();
  assert.notEqual(f.current().id, old.id);
  assert.ok(f.launches.some(call => call.args[0] === '-close' && call.args[1] === old.id));
  f.launches[0].child.emit('exit', -1);
  f.sample([old]);
  await flush();
  assert.equal(delivered, false);
  f.sample([f.current()]);
  await second;
  assert.equal(f.errors.length, 0);
});

test('native rejection and absent history never confirm a Windows delivery', async t => {
  for (const reason of ['native', 'absent', 'history']) {
    const f = fixture(t);
    const showing = assert.rejects(f.show(), /rejected|did not confirm|Unavailable/);
    await flush();
    if (reason === 'native') {
      f.launches[0].child.emit('exit', -1);
      f.sample([f.current()]);
    } else if (reason === 'history') {
      f.pending.shift().reject(new Error('Unavailable'));
    } else {
      for (let i = 0; i < 5; i++) { f.sample([]); await flush(); }
    }
    await showing;
    assert.equal(f.errors.length, 1);
    assert.equal(await f.desktop.isPresent('one'), false);
  }
});

test('removal or loss of history stops a confirmed notification without acknowledging it', async t => {
  const f = fixture(t);
  let acknowledged = false;
  const showing = f.show(() => { acknowledged = true; });
  await flush();
  f.sample([f.current()]);
  await showing;
  f.desktop.handleEvent({ notificationId: f.current().id, action: 'timedout' });
  assert.equal(f.removed.length, 0);
  f.state.emit('snapshot', { historyError: 'Unavailable' });
  assert.deepEqual(f.removed, ['one']);
  assert.equal(acknowledged, false);
  f.desktop.handleEvent({ notificationId: f.current().id, action: 'buttonClicked', button: options.label });
  assert.equal(acknowledged, true);
});

test('acknowledging while delivery confirmation is pending leaves no phantom failure', async t => {
  const f = fixture(t);
  const showing = f.show(() => f.desktop.dismiss('one'));
  await flush();
  f.desktop.handleEvent({ notificationId: f.current().id, action: 'buttonClicked', button: options.label });
  f.sample([]);
  await showing;
  assert.equal(f.errors.length, 0);
  assert.equal(await f.desktop.isPresent('one'), false);
});
