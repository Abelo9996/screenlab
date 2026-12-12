import { command } from './project.js';

// Limit the transport to DOM geometry. Never run a supplied script, connect
// to a page-provided host or leave a debug port forwarded after inspection.
export async function androidRect(device, selector, run = command, inspect = box) {
  const adb = (...args) => run('adb', ['-s', device.device, ...args]);
  const pid = (await adb('shell', 'pidof', '-s', device.app)).trim();
  if (!/^\d+$/.test(pid)) throw Error('Start the selected Android app first');
  const port = (await adb('forward', 'tcp:0', 'localabstract:webview_devtools_remote_' + pid)).trim();
  if (!/^\d{1,5}$/.test(port)) throw Error('Unable to forward the selected WebView');
  try {
    const base = '127.0.0.1:' + port;
    const list = await fetch('http://' + base + '/json/list', {
      redirect: 'error',
      signal: AbortSignal.timeout(3500),
    })
      .then((r) => r.json())
      .catch(() => {
        throw Error('Enable WebView debugging in the selected Android debug build');
      });
    const pages = list.filter((p) => p.type === 'page' && p.webSocketDebuggerUrl);
    if (pages.length !== 1) throw Error('Expected one debuggable WebView in the selected app');
    const path = new URL(pages[0].webSocketDebuggerUrl).pathname;
    if (!/^\/devtools\/page\/[a-z0-9_.-]+$/i.test(path)) throw Error('Unexpected WebView debugger path');
    return await inspect('ws://' + base + path, selector);
  } finally {
    await adb('forward', '--remove', 'tcp:' + port);
  }
}
export async function box(url, selector) {
  const socket = new WebSocket(url);
  let id = 0;
  function next(method, params) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail('WebView inspection timed out'), 4000);
      const fail = (message) => {
        clearTimeout(timer);
        reject(Error(message));
      };
      socket.onerror = socket.onclose = () => fail('WebView disconnected');
      const done = (value) => {
        clearTimeout(timer);
        resolve(value);
      };
      if (!method) {
        socket.onopen = () => done();
        return;
      }
      const seq = ++id;
      socket.onmessage = (e) => {
        let reply;
        try {
          reply = JSON.parse(e.data);
        } catch {
          return fail('Invalid WebView response');
        }
        if (reply.id !== seq) return;
        if (reply.error) return fail('Cannot read visible DOM geometry. Check the CSS selector.');
        done(reply.result);
      };
      socket.send(JSON.stringify({ id: seq, method, params }));
    });
  }
  try {
    await next();
    const { root } = await next('DOM.getDocument', { depth: 0 });
    const { nodeIds } = await next('DOM.querySelectorAll', { nodeId: root.nodeId, selector });
    if (nodeIds.length !== 1) throw Error('Choose one DOM element. Matched ' + nodeIds.length);
    const { model } = await next('DOM.getBoxModel', { nodeId: nodeIds[0] });
    const xs = model.border.filter((_, i) => i % 2 === 0),
      ys = model.border.filter((_, i) => i % 2);
    return {
      x: Math.min(...xs),
      y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
      units: 'CSS pixels',
    };
  } finally {
    socket.close();
  }
}
