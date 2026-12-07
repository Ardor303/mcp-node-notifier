import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export function notificationPolicy({ mode, setting, error } = {}) {
  if ([1, 2, 3, 4].includes(setting)) return { paused: true, customAudio: false, reason: 'notifications-disabled' };
  if ([1, 2].includes(mode)) return { paused: true, customAudio: false, reason: 'do-not-disturb' };
  if (mode === 0 && setting === 0 && !error) return { paused: false, customAudio: true, reason: null };
  // Older Windows builds lack NotificationMode. Native sound still obeys Windows
  // settings; never play independent audio when we cannot establish the state.
  return { paused: false, customAudio: false, reason: 'windows-state-unavailable' };
}

export class WindowsNotificationState extends EventEmitter {
  constructor({ appId, pipeName = '', launch = spawn, clock = globalThis, log = console.error }) {
    super();
    Object.assign(this, { appId, pipeName, launch, clock, log });
    this.policy = notificationPolicy();
    this.closed = false;
    this.ready = null;
  }

  async read() {
    if (this.closed) return notificationPolicy();
    if (!this.ready) {
      this.ready = new Promise(resolve => { this.resolveReady = resolve; });
      this.start();
    }
    await this.ready;
    return this.policy;
  }

  async notifications() {
    await this.read();
    if (this.closed) throw new Error('Windows notification status is closed.');
    // Always use a new sample. A cached toast could have been removed since the
    // last heartbeat, or could belong to the previous delivery attempt.
    return new Promise((resolve, reject) => {
      const finish = (error, value) => {
        this.clock.clearTimeout(timer);
        this.off('snapshot', receive);
        if (error) reject(error); else resolve(value);
      };
      const receive = status => {
        if (status.historyError || !Array.isArray(status.notifications)
          || !status.notifications.every(n => n && typeof n.id === 'string'
            && Array.isArray(n.buttons) && n.buttons.every(b => typeof b === 'string'))) {
          finish(new Error('Cannot verify Windows notification delivery: notification history is unavailable.'));
        } else finish(null, status.notifications);
      };
      const timer = this.clock.setTimeout(() => finish(new Error('Windows notification history timed out.')), 2500);
      this.on('snapshot', receive);
    });
  }

  update(value) {
    const changed = JSON.stringify(value) !== JSON.stringify(this.policy);
    this.policy = value;
    this.resolveReady?.();
    this.resolveReady = null;
    if (changed) this.emit('change', value);
  }

  start() {
    if (this.closed) return;
    let child;
    try {
      child = this.launch(path.join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'), [
        '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        fileURLToPath(new URL('../scripts/watch-windows-notifications.ps1', import.meta.url)), '-AppId', this.appId,
        '-PipeName', this.pipeName
      ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) { this.failed(error); return; }
    this.child = child;
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
    const lines = createInterface({ input: child.stdout });
    this.lines = lines;
    const heartbeat = () => {
      this.clock.clearTimeout(this.watchdog);
      this.watchdog = this.clock.setTimeout(() => this.failed(new Error('Windows notification status timed out.'), child), 10000);
    };
    heartbeat();
    lines.on('line', line => {
      if (this.closed || this.child !== child) return;
      try {
        if (line.length > 262144) throw new Error('Status response too large.');
        const status = JSON.parse(line);
        if (!status || typeof status !== 'object') throw new Error('Invalid status response.');
        heartbeat();
        this.update(notificationPolicy(status));
        this.emit('snapshot', status);
      } catch (error) { this.failed(error, child); }
    });
    child.once('error', error => this.failed(error, child));
    child.once('exit', code => this.failed(new Error(`Windows notification status helper exited (${code}). ${stderr.trim()}`), child));
  }

  failed(error, child = this.child) {
    if (this.closed || (child && child !== this.child)) return;
    this.clock.clearTimeout(this.watchdog);
    this.lines?.close();
    this.lines = null;
    this.child = null;
    child?.stdin?.end();
    child?.kill();
    // Keep an established pause through a helper failure. Otherwise use native
    // notifications until the state can be read again.
    this.update(this.policy.paused
      ? { paused: true, customAudio: false, reason: 'windows-state-unavailable' }
      : notificationPolicy());
    this.emit('snapshot', { historyError: error.message });
    this.log(`[windows notifications] ${error.message}`);
    this.clock.clearTimeout(this.retry);
    this.retry = this.clock.setTimeout(() => this.start(), 5000);
  }

  close() {
    this.closed = true;
    this.clock.clearTimeout(this.watchdog);
    this.clock.clearTimeout(this.retry);
    this.resolveReady?.();
    this.resolveReady = null;
    this.lines?.close();
    this.child?.stdin?.end();
    this.child?.kill();
    this.child = null;
    this.emit('snapshot', { historyError: 'Windows notification status is closed.' });
    this.removeAllListeners();
  }
}
