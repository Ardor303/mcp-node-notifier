import { NotificationCenter, NotifySend } from 'node-notifier';
import { createRequire } from 'node:module';
import path from 'node:path';
import net from 'node:net';
import { spawn, fork } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { WindowsNotificationState } from './windows-notification-state.js';

export function parseWindowsEvent(buffer) {
  const text = buffer.toString('utf16le').replace(/\0+$/, '');
  return Object.fromEntries(text.split(';').flatMap(part => {
    const index = part.indexOf('=');
    return index < 0 ? [] : [[part.slice(0, index), part.slice(index + 1)]];
  }));
}

export function isAcknowledgement(metadata, label) {
  return metadata?.activationType === label
    || metadata?.activationType === 'actionClicked' && metadata?.activationValue === label
    || metadata?.action === 'buttonClicked' && metadata?.button === label;
}

// SnoreToast also returns -1 when its own 60-second event wait expires. That
// does not mean delivery failed; the persistent pipe still accepts later clicks.
export function isWindowsDeliveryFailure(code, elapsedMs) {
  return (code === -1 || code === 4294967295) && elapsedMs < 59000;
}

// node-notifier closes its Windows callback pipe when the banner times out.
// Keep our own pipe open so clicks in Notification Center can still acknowledge
// reminders. The native backend itself comes from the node-notifier dependency.
export class WindowsDesktop extends EventEmitter {
  constructor({ launch = spawn, notificationState } = {}) {
    super();
    this.launch = launch;
    const require = createRequire(import.meta.url);
    const packageRoot = path.dirname(require.resolve('node-notifier/package.json'));
    this.binary = path.join(packageRoot, 'vendor/snoreToast', `snoretoast-x${process.arch === 'ia32' ? '86' : '64'}.exe`);
    this.pipe = `\\\\.\\pipe\\mcp-node-notifier-${randomUUID()}`;
    // Default AppUserModelID of the binaries bundled with pinned node-notifier 12.1.0.
    this.notificationState = notificationState ?? new WindowsNotificationState({
      appId: `Snore.DesktopToasts.${process.arch === 'ia32' ? '0.7.0' : '0.9.1'}`, pipeName: this.pipe
    });
    this.entries = new Map();
    this.children = new Set();
    this.sockets = new Set();
    this.ready = null;
    this.closed = false;
    this.onSnapshot = status => {
      for (const [id, entry] of this.entries) {
        if (entry.confirmed && (status.historyError || !this.contains(status.notifications, entry))) {
          entry.confirmed = false;
          this.emit('removed', id);
        }
      }
    };
    this.notificationState.on('snapshot', this.onSnapshot);
  }

  getNotificationPolicy() { return this.notificationState.read(); }
  onNotificationPolicyChange(listener) {
    this.notificationState.on('change', listener);
    return () => this.notificationState.off('change', listener);
  }
  onNotificationRemoved(listener) {
    this.on('removed', listener);
    return () => this.off('removed', listener);
  }

  contains(notifications, entry) {
    return Array.isArray(notifications) && notifications.some(n => n?.id === String(entry.nativeId)
      && (!entry.acknowledge || Array.isArray(n.buttons) && n.buttons.includes(entry.label)));
  }

  async isPresent(id) {
    const entry = this.entries.get(id);
    if (!entry || entry.error) return false;
    const notifications = await this.notificationState.notifications();
    return this.entries.get(id) === entry && !entry.error && this.contains(notifications, entry);
  }

  handleEvent(event) {
    if (process.env.MCP_NOTIFIER_DEBUG === '1') console.error('[toast event]', JSON.stringify(event));
    const nativeId = String(event.notificationId ?? event.id ?? '');
    for (const entry of this.entries.values()) {
      if (String(entry.nativeId) !== nativeId) continue;
      if (isAcknowledgement(event, entry.label)) entry.onAck();
      else if (event.action === 'error') entry.fail(new Error('Windows rejected the toast notification.'));
    }
  }

  start() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      this.server = net.createServer(socket => {
        this.sockets.add(socket);
        const chunks = [];
        let size = 0;
        socket.on('data', chunk => { size += chunk.length; if (size > 16384) socket.destroy(); else chunks.push(chunk); });
        socket.on('error', () => {});
        socket.on('close', () => this.sockets.delete(socket));
        socket.on('end', () => {
          if (size > 16384) return;
          this.handleEvent(parseWindowsEvent(Buffer.concat(chunks)));
        });
      });
      this.server.once('error', reject);
      this.server.listen(this.pipe, resolve);
    });
    return this.ready;
  }

  async show(options, onAck, onError) {
    await this.start();
    if (this.closed) throw new Error('Windows desktop is closed.');
    this.dismiss(options.id);
    // A fresh tag prevents an older toast from falsely confirming this attempt.
    const entry = { nativeId: randomInt(1, 2147483647), onAck, label: options.label,
      acknowledge: options.acknowledge, confirmed: false, error: null };
    entry.fail = error => {
      if (this.entries.get(options.id) !== entry || entry.error) return;
      entry.error = error;
      entry.confirmed = false;
      this.emit('removed', options.id);
      onError(error);
    };
    this.entries.set(options.id, entry);
    const args = ['-t', options.title, '-m', options.message, '-id', String(entry.nativeId), '-pipeName', this.pipe, '-d', 'long'];
    if (options.acknowledge) args.push('-b', options.label);
    if (options.icon) args.push('-p', options.icon);
    args.push(...(options.sound ? ['-s', 'Notification.Default'] : ['-silent']));
    try {
      await new Promise((resolve, reject) => {
        const startedAt = Date.now();
        const child = this.launch(this.binary, args, { windowsHide: true, stdio: 'ignore' });
        this.children.add(child);
        child.once('spawn', resolve);
        child.once('error', error => { this.children.delete(child); entry.fail(error); reject(error); });
        child.once('exit', code => {
          this.children.delete(child);
          if (process.env.MCP_NOTIFIER_DEBUG === '1') console.error('[toast exit]', code, Date.now() - startedAt);
          if (isWindowsDeliveryFailure(code, Date.now() - startedAt)) entry.fail(new Error('Windows rejected the toast notification.'));
        });
      });
      // Each sample is fresh and normally arrives within one second. A helper
      // error, missing acknowledgement button or an unconfirmed toast is silent.
      for (let attempt = 0; attempt < 5; attempt++) {
        if (this.entries.get(options.id) !== entry) return;
        if (entry.error) throw entry.error;
        const notifications = await this.notificationState.notifications();
        if (this.entries.get(options.id) !== entry) return;
        if (entry.error) throw entry.error;
        if (this.contains(notifications, entry)) { entry.confirmed = true; return; }
      }
      throw new Error(`Windows did not confirm the notification${options.acknowledge ? ' and its acknowledgement button' : ''} in Notification Center.`);
    } catch (error) { entry.fail(error); throw error; }
  }

  dismiss(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    const child = this.launch(this.binary, ['-close', String(entry.nativeId)], { windowsHide: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  }

  async close() {
    this.closed = true;
    this.notificationState.off('snapshot', this.onSnapshot);
    this.notificationState.close();
    for (const id of this.entries.keys()) this.dismiss(id);
    for (const child of this.children) child.kill();
    for (const socket of this.sockets) socket.destroy();
    if (this.server?.listening) await new Promise(resolve => this.server.close(resolve));
    this.removeAllListeners();
  }
}

export class LinuxDesktop {
  constructor({ launch = fork, kill = process.kill.bind(process) } = {}) {
    this.launch = launch;
    this.kill = kill;
    this.children = new Map();
  }
  async show(options, onAck, onError) {
    this.dismiss(options.id);
    const child = this.launch(new URL('./linux-worker.js', import.meta.url), [], {
      detached: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc']
    });
    this.children.set(options.id, child);
    let stderr = '';
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
    child.on('message', result => {
      if (this.children.get(options.id) !== child) return;
      if (result.error) onError(new Error(result.error));
      else if (isAcknowledgement(result.metadata, options.label)) onAck();
    });
    child.once('error', onError);
    child.once('exit', code => {
      if (this.children.get(options.id) !== child) return;
      this.children.delete(options.id);
      if (code) onError(new Error(`Linux notification helper exited (${code}): ${stderr.trim()}`));
    });
    child.send({
      title: options.title, message: options.message,
      ...(options.icon ? { icon: options.icon } : {}),
      ...(options.acknowledge ? { actions: [options.label] } : {}),
      'app-name': 'MCP Node Notifier', timeout: options.acknowledge ? 0 : 10,
      hint: options.sound ? 'string:sound-name:dialog-information' : 'boolean:suppress-sound:true'
    }, error => { if (error && this.children.get(options.id) === child) onError(error); });
  }
  dismiss(id) {
    const child = this.children.get(id);
    if (!child) return;
    this.children.delete(id);
    if (child.pid) {
      try { this.kill(-child.pid, 'SIGTERM'); }
      catch (error) { if (error.code !== 'ESRCH') child.kill(); }
    }
  }
  async close() { for (const id of this.children.keys()) this.dismiss(id); }
}

export class StandardDesktop {
  constructor(platform, factory) {
    this.platform = platform;
    this.factory = factory || (() => platform === 'darwin' ? new NotificationCenter({ withFallback: false }) : new NotifySend());
    this.instances = new Map();
  }
  async show(options, onAck, onError) {
    this.dismiss(options.id);
    const notifier = this.factory();
    this.instances.set(options.id, notifier);
    notifier.notify({
      title: options.title, message: options.message,
      ...(options.acknowledge ? { actions: [options.label] } : {}),
      ...(this.platform === 'darwin'
        ? { sound: options.sound, group: options.id, timeout: options.acknowledge ? false : 10 }
        : { ...(options.icon ? { icon: options.icon } : {}), 'app-name': 'MCP Node Notifier', timeout: 10,
            hint: options.sound ? 'string:sound-name:dialog-information' : 'boolean:suppress-sound:true' })
    }, (error, response, metadata) => {
      if (error) onError(error);
      else if (isAcknowledgement(metadata, options.label) || isAcknowledgement(response, options.label)) onAck();
    });
  }
  dismiss(id) { this.instances.get(id)?.clearAll?.(); this.instances.delete(id); }
  async close() { for (const id of this.instances.keys()) this.dismiss(id); }
}

export function createDesktop(platform = process.platform) {
  if (platform === 'win32') return new WindowsDesktop();
  if (platform === 'linux') return new LinuxDesktop();
  if (platform === 'darwin') return new StandardDesktop(platform);
  throw new Error(`Unsupported platform: ${platform}`);
}
