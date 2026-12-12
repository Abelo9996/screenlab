export type Engine = 'chromium' | 'firefox' | 'webkit';
export type Viewport = { id: string; width: number; height: number };
type Locator = { text: string; role?: string } | { selector: string };
export type Step = { target?: string } & (
  | ({ action: 'click' | 'expect' } & Locator)
  | ({ action: 'fill'; value: string } & Locator)
  | { action: 'key'; value: string }
  | { action: 'scroll'; value: 'up' | 'down' }
  | { action: 'tap'; target: string; x: number; y: number }
  | {
      action: 'simulate';
      target: string;
      value:
        | 'light'
        | 'dark'
        | 'rotate'
        | 'offline'
        | 'online'
        | 'slow-3g'
        | 'reduce-motion'
        | 'normal-motion'
        | 'large-text'
        | 'default-text';
    }
  | { action: 'inspect' }
);
export type Scan = { target: string; from?: number; to?: number; step?: number };
export type Journey = { url?: string; screens?: Viewport[]; steps?: Step[]; scan?: Scan };
export type Command =
  | { op: 'open'; flow: Journey }
  | { op: 'act'; step: Step }
  | { op: 'scan'; scan: Scan }
  | { op: 'refresh'; target?: string }
  | { op: 'state' | 'replay' };

export interface Measurement {
  width: number;
  excess: number;
  controls: Array<{
    issue: 'clipped label' | 'small target';
    element: string;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
  suspects: Array<{ selector: string; overflow: number; top: number }>;
}
export interface Capture {
  id: string;
  error?: string;
  runtime?: string;
  emulator?: boolean;
  axe?: boolean;
  preview?: boolean;
  refreshError?: string;
  title?: string;
  url?: string;
  width?: number;
  height?: number;
  /** Base64 PNG. May be absent on device or navigation failure. */
  image?: string;
  tree?: string;
  logs?: string[];
  metrics?: Measurement;
}
type Edge = { last: number; first: number; overflow: boolean };
type Outcome = { id: string; error?: string; overflow?: number; controlHints?: number };
type Summary = { screens: Outcome[]; overflowingWidths?: number[]; transitions?: Edge[] };
export interface Poll {
  revision: number;
  busy?: boolean;
}
export interface State extends Poll {
  busy: boolean;
  engine: Engine;
  flow?: Journey;
  cards: Capture[];
  native: Array<{ id: string; app: string; preview?: boolean }>;
  history: Array<{ action: Step['action'] | 'open'; events: Outcome[] }>;
  scan?: {
    id: string;
    from: number;
    to: number;
    step: number;
    edges: Edge[];
    measurements: Measurement[];
  } | null;
  comparison?: { before: Summary; after: Summary } | null;
}
export interface FrameOptions {
  columns?: number;
  rows?: number;
  color?: boolean;
  target?: string;
}
export interface Connection {
  request(command: { op: 'poll' }): Promise<Poll>;
  request(command: Command): Promise<State>;
  frame(options?: FrameOptions): Promise<string>;
}
export interface Workspace extends Connection {
  url: string;
  close(): Promise<void>;
}
export function renderFrame(state: State, options?: FrameOptions): string;
export function connectLab(options?: { port?: number }): Connection;
export function createWorkspace(options?: {
  engine?: Engine;
  native?: string[];
  port?: number;
}): Promise<Workspace>;
