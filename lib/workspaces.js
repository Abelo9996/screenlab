import { resolve } from 'node:path';
import { Lab } from './lab.js';
import { Live } from './live.js';

// One lab per project, so several projects can stay open and be worked on at the same time.
// The lab the CLI started is the shared one. Projects reuse its browser.
export class Workspaces {
  constructor(main, status) {
    this.main = main;
    this.status = status;
    this.labs = new Map();
    this.lives = new Map();
    this.add('', main);
  }
  add(root, lab) {
    this.labs.set(root, lab);
    // A simulator or emulator shows one app at a time: the project that opens it last has it.
    lab.claim = async (devices) => {
      for (const other of this.labs.values())
        if (other !== lab) for (const d of devices) await other.release(d.device);
    };
    return lab;
  }
  get(root) {
    const key = root ? resolve(root) : '';
    if (this.labs.has(key)) return this.labs.get(key);
    const lab = new Lab({
      engine: this.main.engine, maxSteps: this.main.maxSteps, progress: this.main.progress,
      'allow-multiple': this.main.allowMultiple,
    });
    lab.owned = this.main.owned;
    lab.sharedDevices = true;
    lab.sharedBrowser = true;
    lab.launch = async () => {
      this.main.browser ??= await (this.launching ??= this.main.launch().finally(() => (this.launching = null)));
      return this.main.browser;
    };
    return this.add(key, lab);
  }
  live(root) {
    const lab = this.get(root);
    if (!this.lives.has(lab)) this.lives.set(lab, new Live(lab, () => this.status(lab)));
    return this.lives.get(lab);
  }
  broadcast(message) {
    for (const live of this.lives.values()) live.send(message);
  }
  roots() {
    return [...this.labs].filter(([, lab]) => lab.cards.length).map(([root]) => root);
  }
  endStreams() {
    for (const live of this.lives.values()) live.close();
    this.lives.clear();
  }
  // The caller owns and closes the main lab.
  async close() {
    this.endStreams();
    for (const [root, lab] of this.labs) {
      if (!root) continue;
      while (lab.busy || lab.refreshing) await new Promise((r) => setTimeout(r, 50));
      await lab.close().catch(() => {});
    }
  }
}
