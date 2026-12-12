import { spawn } from 'node:child_process';
import { executable } from './ios.js';

// Only observations use the persistent connection. A broken pipe can fall back
// to an independent capture without risking a second input event.
export class IOSReader {
  constructor(device, start = spawn) {
    this.device = device;
    this.start = start;
  }
  async #read(command) {
    if (this.disabled) return;
    if (this.pending) throw Error('Concurrent iOS observation');
    try {
      if (!this.child) {
        const child = this.start(executable, ['serve', '--udid', this.device], {
          stdio: ['pipe', 'pipe', 'ignore'],
        });
        this.child = child;
        let buffer = '';
        const fail = () => {
          if (this.child === child) this.close();
        };
        child.once('error', fail);
        child.once('close', fail);
        child.stdin.on('error', fail);
        child.stdout.on('error', fail);
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (part) => {
          if (this.child !== child) return;
          buffer += part;
          if (buffer.length > 8 * 1024 * 1024) return fail();
          const end = buffer.indexOf('\n');
          if (end === -1) return;
          if (!this.pending || end !== buffer.length - 1) return fail();
          const line = buffer.slice(0, end);
          buffer = '';
          this.pending(line);
        });
        const hello = await this.#line();
        if (
          !hello.data?.result?.ready ||
          hello.data.result.udid?.toLowerCase() !== this.device.toLowerCase()
        )
          throw Error('Unexpected simulator');
      }
      const reply = await this.#line(command);
      if (reply.didError || reply.error || !reply.data) return;
      return reply;
    } catch {
      this.disabled = true;
      this.close();
    }
  }
  async #line(command) {
    const line = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.close(), command?.startsWith('screenshot') ? 5000 : 30000);
      this.pending = (value) => {
        clearTimeout(timer);
        this.pending = null;
        if (value) resolve(value);
        else reject(Error('AXe disconnected'));
      };
      if (command) this.child.stdin.write(command + '\n');
    });
    return JSON.parse(line);
  }
  async screenshot(file) {
    if (/["\\\r\n]/.test(file)) return false;
    const reply = await this.#read('screenshot --output "' + file + '"');
    return !!reply?.data?.result?.path;
  }
  async tree(web) {
    const reply = await this.#read(web ? 'describe-ui --agent --web' : 'describe-ui --minimal-keys');
    if (web && reply?.data?.capture) return JSON.stringify(reply);
    if (!web && Array.isArray(reply?.data?.result)) return JSON.stringify(reply.data.result);
  }
  close() {
    const child = this.child;
    this.child = null;
    this.pending?.();
    child?.stdin.end();
    child?.kill();
  }
}
