export type Engine = 'chromium' | 'firefox' | 'webkit';
export type Viewport = { id: string; width: number; height: number };
type Locator = { text: string; labels?: Record<string, string>; role?: string } | { selector: string };
export type Step = {
  target?: string;
  unit?: 'fraction';
  clear?: boolean;
  paste?: boolean;
  index?: number;
  iosPoint?: { x: number; y: number };
  exclude?: Array<'ios' | 'android'>;
} & (
  | {
      action: 'permission';
      target: string;
      text: 'microphone' | 'camera';
      value: 'grant' | 'deny' | 'reset';
    }
  | ({ action: 'pick' | 'file' | 'dialog'; target: string; value?: string } & Locator)
  | ({ action: 'date'; target: string; value: string } & Locator)
  | ({ action: 'click' } & Locator)
  | ({ action: 'expect'; value?: string } & Locator)
  | ({ action: 'fill'; value: string; cursorFallback?: boolean } & Locator)
  | { action: 'key'; value: string }
  | { action: 'scroll'; value: 'up' | 'down'; x?: number; y?: number; distance?: number }
  | {
      action: 'swipe' | 'drag';
      target: string;
      x: number;
      y: number;
      endX: number;
      endY: number;
      ms?: number;
    }
  | { action: 'type'; target: string; value: string }
  | { action: 'wait'; ms: number }
  | { action: 'wait'; value: 'stable' }
  | { action: 'home' | 'back'; target: string }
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
  | { action: 'inspect' | 'see' }
  | ({ action: 'tap' } & Locator)
  | ({ action: 'type'; value: string } & Locator)
);
export type Scan = { target: string; from?: number; to?: number; step?: number };
export type Journey = {
  minTarget?: number;
  url?: string;
  screens?: Viewport[];
  steps?: Step[];
  scan?: Scan;
};
export type Command = {
  frame?: { format?: 'png' | 'jpeg'; width?: number };
  detail?: 'full' | 'tree' | 'image' | 'summary' | 'light';
  screen?: string;
} & (
  | { op: 'pause'; target: 'ios' | 'android'; paused: boolean }
  | { op: 'open'; flow: Journey; relaunch?: boolean }
  | { op: 'recover'; target: string; mode: 'drop' | 'retry'; revision: number }
  | { op: 'act'; step: Step; replaceRefused?: number }
  | { op: 'rect'; target: 'android'; selector: string }
  | { op: 'scan'; scan: Scan }
  | { op: 'refresh'; target?: string }
  | { op: 'state'; refresh?: boolean }
  | { op: 'replay' }
);

export interface Measurement {
  frameScope?: 'viewport';
  offscreen?: number;
  framesNote?: string;
  minimum?: number;
  frames?: Array<{
    element: string;
    label: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
  truncated?: Array<{
    reason: string;
    text: string;
    element: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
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
export type Environment = {
  device: string;
  model: string;
  os: string;
  theme: string;
  textSize: string;
  motion: string;
  graphics: string;
  load: { average: number; cores: number; overloaded: boolean };
};
type Permission = {
  name: string;
  requested: string;
  state: string;
  verified: true;
  enforcement?: 'not testable here';
};
type Check = {
  step?: number;
  action: string;
  environment?: Environment;
  warning?: string;
  permission?: Permission;
  inputMethod?: string;
};
export interface Capture {
  environment?: Environment;
  settled?: boolean;
  coordinateUnit?: 'points' | 'pixels' | 'css-pixels';
  paused?: boolean;
  changed?: boolean;
  changeWarning?: string;
  errorInfo?: { step: number; target: string; cause: string; action: string; detail: string };
  id: string;
  error?: string;
  runtime?: string;
  emulator?: boolean;
  axe?: boolean;
  preview?: boolean;
  scale?: number;
  timings?: Record<string, number>;
  warning?: string;
  captureFailed?: boolean;
  refreshError?: string;
  refreshErrorInfo?: Capture['errorInfo'];
  title?: string;
  url?: string;
  width?: number;
  height?: number;
  imageType?: 'image/png' | 'image/jpeg';
  imageWidth?: number;
  imageHeight?: number;
  captureSource?: 'axe' | 'simctl';
  /** Base64 image (PNG by default). May be absent on device or navigation failure. */
  image?: string;
  tree?: string;
  logs?: string[];
  metrics?: Measurement;
  targetHints?: Array<{
    label: string;
    width: number;
    height: number;
    unit: 'pt' | 'dp';
    minimum: number;
    frame: { x: number; y: number; width: number; height: number };
  }>;
}
type Edge = { last: number; first: number; overflow: boolean };
type Outcome = {
  status?: 'not testable here';
  environment?: Environment;
  warning?: string;
  permission?: Permission;
  inputMethod?: string;
  blockedBy?: number;
  paused?: boolean;
  changed?: boolean;
  changeWarning?: string;
  cause?: string;
  refused?: boolean;
  id: string;
  error?: string;
  overflow?: number;
  controlHints?: number;
};
type Summary = { screens: Outcome[]; overflowingWidths?: number[]; transitions?: Edge[] };
export interface Poll {
  revision: number;
  busy?: boolean;
  phase?: string;
}
export interface State extends Poll {
  coverage: Array<{
    id: string;
    environment?: Environment;
    checked: Check[];
    unchecked: (Check & { reason: string })[];
  }>;
  paused?: string[];
  operation?: { op: 'act' | 'pause' | 'refresh' | 'recover'; step: number; events: Outcome[] };
  rect?: { x: number; y: number; width: number; height: number; units: 'CSS pixels' };
  busy: boolean;
  maxSteps: number;
  recoveries?: Array<{
    mode: 'drop' | 'retry' | 'replace';
    target: string;
    revision: number;
    action: string;
    error: string;
  }>;
  engine: Engine;
  flow?: Journey;
  cards: Capture[];
  native: Array<{ id: string; app: string; preview?: boolean }>;
  history: Array<{
    action: Step['action'] | 'open';
    events: Outcome[];
    replacedRefusal?: { step: Step; error: string };
  }>;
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
  allowMultiple?: boolean;
  maxSteps?: number;
  port?: number;
}): Promise<Workspace>;
