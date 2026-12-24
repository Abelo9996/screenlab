import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { Native } from '../lib/native.js';
import { Lab, step } from '../lib/lab.js';
import { junit } from '../lib/junit.js';
import { createServer } from 'node:http';
import { once } from 'node:events';

function android() {
  let shots = 0;
  const device = new Native('android:emulator-5554:org.example.fixture', async ([cmd, path]) => {
    if (cmd === 'screenshot') {
      const p = new PNG({ width: 8, height: 8 });
      p.data.fill(Math.min(++shots, 2));
      await writeFile(path, PNG.sync.write(p));
    }
  });
  device.adb = async (...args) => ({
    stdout:
      {
        'getprop ro.product.model': 'Pixel 6',
        'getprop ro.build.version.release': '15',
        'dumpsys SurfaceFlinger': 'GLES: Android Emulator OpenGL ES Translator (Google SwiftShader)',
        'settings get system font_scale': '1.5',
        'cmd uimode night': 'Night mode: yes',
        'settings get global animator_duration_scale': '0',
      }[args.join(' ')] ?? '',
  });
  return { device, shots: () => shots };
}

test('Android evidence identifies software rendering and waits for two equal frames after input', async () => {
  const { device, shots } = android();
  await device.act({ action: 'tap', x: 2, y: 2 });
  const c = await device.read(false, 'image');
  assert.equal(shots(), 3);
  assert.equal(c.environment.model, 'Pixel 6');
  assert.equal(c.environment.os, 'Android 15');
  assert.equal(c.environment.graphics, 'software');
  assert.equal(c.environment.textSize, '1.5');
  assert.equal(c.environment.theme, 'dark');
  assert.equal(c.environment.motion, 'reduced');
  assert.match(c.warning, /software graphics/i);
});
test('graphics selection has a host default and an explicit software retry', async () => {
  const { graphicsMode } = await import('../lib/ownership.js');
  assert.equal(graphicsMode(undefined, 'darwin'), 'host');
  assert.equal(graphicsMode('software'), 'software');
  assert.throws(() => graphicsMode('wrong'), /graphics/);
});
test('Android motion actions update and verify three system animation scales', async () => {
  const { device } = android();
  const calls = [];
  device.adb = async (...args) => {
    calls.push(args);
    return { stdout: '0' };
  };
  await device.act({ action: 'simulate', value: 'reduce-motion' });
  assert.equal(calls.filter((a) => a[1] === 'put' && a[4] === '0').length, 3);
  await assert.rejects(device.act({ action: 'simulate', value: 'normal-motion' }), /not testable here/i);
});
test('iOS microphone revoke cannot pass solely on simctl exit status', async () => {
  const lab = new Lab({ native: ['ios-axe:phone:org.example.form'] });
  const d = lab.native[0],
    calls = [];
  d.sim = async (...args) => calls.push(args);
  d.authorization = async () => 'unknown';
  d.open = async () => {};
  d.read = async () => ({ id: 'ios', image: 'png', environment: { model: 'iPhone', os: 'iOS 26.5' } });
  const result = await lab.run({
    op: 'open',
    flow: { steps: [{ action: 'permission', target: 'ios', text: 'microphone', value: 'deny' }] },
  });
  assert.deepEqual(calls, [['privacy', 'phone', 'revoke', 'microphone', 'org.example.form']]);
  assert.match(result.cards[0].error, /not testable here/i);
  assert.equal(result.history[1].events[0].status, 'not testable here');
  assert.match(junit(result), /<skipped/);
  assert.equal(result.coverage[0].unchecked[0].action, 'permission');
});
test('Android permissions require observed state and reject a stale grant', async () => {
  const { device } = android();
  device.adb = async (...a) => ({
    stdout:
      a[0] === 'dumpsys' ? 'android.permission.RECORD_AUDIO: granted=true, flags=[ USER_SET ]' : '',
  });
  const s = { action: 'permission', text: 'microphone', target: 'android', value: 'grant' };
  assert.equal((await device.act(s)).verified, true);
  await assert.rejects(device.act({ ...s, value: 'deny' }), /not testable here/i);
});
test('run coverage separates steps across targets and never counts skips as checks', async () => {
  const lab = new Lab();
  lab.sessions = ['ios', 'android'].map((id) => ({
    id,
    open: async () => {},
    read: async () => ({ id, environment: { model: id } }),
    act: async () => {
      if (id === 'ios') throw Error('Missing field');
    },
  }));
  lab.flow = { steps: [] };
  await lab.execute();
  await lab.execute({ action: 'click', text: 'Done', target: 'ios' });
  await lab.execute({ action: 'expect', text: 'Saved' });
  const [ios, android] = lab.state().coverage;
  assert.equal(ios.checked.length, 1);
  assert.equal(ios.unchecked.length, 2);
  assert.equal(android.unchecked[0].reason, 'not targeted');
  assert.equal(android.checked.at(-1).action, 'expect');
  assert.equal(android.checked.at(-1).environment.model, 'android');
});
test('native selection and dialog actions address visible controls and reject unsafe parameters', async () => {
  const { device } = android();
  const calls = [];
  device.call = async (...a) => {
    calls.push(a);
    return '';
  };
  for (const action of ['pick', 'dialog', 'file'])
    await device.act(step.parse({ action, target: 'android', text: 'Choose' }));
  assert.equal(calls.filter((a) => a[0] === 'press').length, 3);
  assert.equal(
    step.safeParse({ action: 'permission', text: 'all', target: 'ios', value: 'grant' }).success,
    false,
  );
  assert.equal(
    step.safeParse({ action: 'file', target: 'web', selector: 'input', value: '../private' }).success,
    false,
  );
});
test('web forms, motion and permission readback work in a real isolated browser context', async (t) => {
  const site = createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(
      '<input id="date" type="date"><input id="name"><select id="pick"><option>A</option><option>B</option></select><input id="file" type="file">',
    );
  });
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  const lab = new Lab();
  t.after(async () => {
    await lab.close();
    site.close();
  });
  const flow = {
    url: 'http://127.0.0.1:' + site.address().port,
    screens: [{ id: 'small', width: 375, height: 700 }],
    steps: [
      { action: 'date', selector: '#date', value: '2026-12-24' },
      { action: 'pick', selector: '#pick', value: 'B' },
      { action: 'file', selector: '#file', value: 'sample.txt' },
      { action: 'fill', selector: '#name', value: '東京' },
      { action: 'simulate', value: 'normal-motion' },
      ...['deny', 'grant', 'reset'].map((value) => ({
        action: 'permission',
        text: 'microphone',
        value,
      })),
    ].map((s) => ({ ...s, target: 'small' })),
  };
  const result = await lab.run({ op: 'open', flow });
  assert.equal(result.cards[0].error, undefined);
  assert.equal(result.cards[0].environment.motion, 'normal');
  assert.deepEqual(
    result.history.slice(-3).map((h) => h.events[0].permission.state),
    ['denied', 'granted', 'prompt'],
  );
  assert.deepEqual(
    await lab.sessions[0].page.evaluate(() =>
      Array.from(document.querySelectorAll('input,select'), (e) => e.files?.[0]?.name ?? e.value),
    ),
    ['2026-12-24', '東京', 'B', 'sample.txt'],
  );
});
test('explicit simulator paste preserves Unicode and records its method without retrying input', async () => {
  const device = new Native('ios-axe:sim:org.example.fixture');
  const calls = [];
  device.axe = async (...a) => calls.push(a);
  device.copy = async (text) => calls.push(['copy', text]);
  const s = { action: 'type', target: 'ios', value: '東京', paste: true };
  assert.equal((await device.act(step.parse(s))).inputMethod, 'simulator paste');
  assert.deepEqual(calls, [
    ['copy', '東京'],
    ['key-combo', '--modifiers', '227', '--key', '25'],
  ]);
  assert.equal(step.safeParse({ ...s, target: 'android' }).success, false);
});
test('overload, software graphics and unsettled frames keep independent evidence', async () => {
  const { pressure } = await import('../lib/ownership.js');
  const { environmentWarning, renderer } = await import('../lib/environment.js');
  const load = pressure({ average: 500, cores: 10 });
  assert.equal(load.overloaded, true);
  const warning = environmentWarning({ graphics: 'software', load }, false);
  assert.match(warning, /overloaded/);
  assert.match(warning, /changing/);
  assert.equal(renderer('GLES: Apple M3 Pro'), 'host');
  assert.equal(renderer('no information'), 'unknown');
});
test('iOS checks the selected app authorization separately from microphone enforcement', async () => {
  const d = new Native('ios-axe:phone:org.example.fixture');
  d.sim = async () => {};
  const step = { action: 'permission', text: 'microphone', target: 'ios' };
  d.authorization = async () => 'granted';
  assert.equal((await d.act({ ...step, value: 'grant' })).state, 'granted');
  await assert.rejects(d.act({ ...step, value: 'deny' }), /observed granted/);
  d.authorization = async () => 'denied';
  await assert.rejects(
    d.act({ ...step, value: 'deny' }),
    (e) => e.permission?.state === 'denied' && e.permission.enforcement === 'not testable here',
  );
  d.authorization = async () => 'prompt';
  assert.equal((await d.act({ ...step, value: 'reset' })).state, 'prompt');
});
test('missing Android settings use observed runtime configuration and animation scale', async () => {
  const { device } = android();
  const run = device.adb;
  device.adb = async (...args) => {
    if (args[0] === 'settings') return { stdout: 'null' };
    if (args[1] === 'activity') return { stdout: 'mGlobalConfiguration={1.25 0mcc0mnc}' };
    if (args[1] === 'window') return { stdout: 'mAnimatorDurationScale=1.0' };
    return run(...args);
  };
  const { environment } = await device.read(true, 'image');
  assert.equal(environment.textSize, '1.25');
  assert.equal(environment.motion, 'normal');
});
test('browser GPU evidence distinguishes software rendering from unreadable metadata', async () => {
  const { webEnvironment } = await import('../lib/environment.js');
  const fake = {
    runtime: 'chromium',
    id: 'phone',
    page: { evaluate: async () => ({}), viewportSize: () => ({ width: 390, height: 844 }) },
    browser: {
      newBrowserCDPSession: async () => ({
        send: async () => ({ gpu: { auxAttributes: { glRenderer: 'ANGLE (Google SwiftShader)' } } }),
        detach: async () => {},
      }),
    },
  };
  assert.equal((await webEnvironment(fake)).graphics, 'software');
  assert.equal((await webEnvironment({ ...fake, browser: {} })).graphics, 'unknown');
});
test('a cold simulator screenshot timeout retries the read once without relaunching', async () => {
  const d = new Native('ios-preview:phone:org.example.fixture');
  const calls = [];
  d.sim = async (...args) => {
    calls.push(args[0]);
    if (args[0] === 'io') {
      if (calls.filter((x) => x === 'io').length === 1) throw Error('Simulator io timed out.');
      await writeFile(args.at(-1), PNG.sync.write(new PNG({ width: 2, height: 2 })));
    }
    return { stdout: '' };
  };
  await d.open();
  const result = await d.read(false, 'image');
  assert.ok(result.image);
  assert.equal(calls.filter((x) => x === 'launch').length, 1);
  assert.equal(calls.filter((x) => x === 'io').length, 2);
  assert.equal(result.timings.screenshotRetries, 1);
});
test('a bare Android WebView is sampled once more and never silently presented as complete', async () => {
  const { device } = android(),
    call = device.call;
  let reads = 0;
  device.call = async (...args) => {
    if (args[0] !== 'snapshot') return call(...args);
    reads++;
    return JSON.stringify({
      nodes: reads === 2 ? [{ kind: 'button', label: 'Next' }] : [{ kind: 'webview' }],
    });
  };
  const recovered = await device.read(true);
  assert.match(recovered.tree, /Next/);
  assert.equal(recovered.timings.treeRetries, 1);
  const missing = await device.read(true);
  assert.equal(reads, 4);
  assert.match(missing.warning, /WebView.*controls/);
});
test('an explicit stable wait cannot pass when the browser reports a settle timeout', async () => {
  const { Web } = await import('../lib/web.js');
  const d = new Web({}, { id: 'phone' }, 'chromium');
  d.page = { evaluate: async () => false };
  await assert.rejects(d.act({ action: 'wait', value: 'stable' }), /did not stabilize/);
});
test('Android 14 exposes the active font scale in the window dump when settings are unset', async () => {
  const { device } = android();
  const run = device.adb;
  device.adb = async (...args) => {
    if (args[0] === 'settings') return { stdout: 'null' };
    if (args[1] === 'activity') return { stdout: '' };
    if (args[1] === 'window')
      return { stdout: '  mGlobalConfiguration={1.0 310mcc260mnc [en_US] ldltr}' };
    return run(...args);
  };
  const { environment } = await device.read(true, 'image');
  assert.equal(environment.textSize, '1.0');
  assert.equal(environment.motion, 'unknown');
});
test('Android captures include static status text after a system dialog', async () => {
  const { device } = android();
  const call = device.call;
  device.call = async (...args) => {
    if (args[0] !== 'snapshot') return call(...args);
    const nodes = [{ kind: 'button', label: 'Ask for microphone' }];
    if (!args.includes('-i')) nodes.push({ kind: 'text', text: 'Access refused' });
    return JSON.stringify({ nodes });
  };
  const card = await device.read(false, 'tree');
  assert.match(card.tree, /Access refused/);
  assert.match(card.tree, /Ask for microphone/);
});

test('Android status bar text cannot hide a bare WebView or appear as a page update', async () => {
  const { device } = android();
  const call = device.call;
  let reads = 0;
  device.call = async (...args) => {
    if (args[0] !== 'snapshot') return call(...args);
    return JSON.stringify({
      nodes: [
        {
          kind: 'text',
          identifier: 'com.android.systemui:id/clock',
          text: '10:0' + reads++,
          rect: { y: 1, height: 127 },
        },
        { kind: 'image', label: 'Android System notification', rect: { y: 1, height: 127 } },
        { kind: 'webview', rect: { y: 128, height: 2200 } },
      ],
    });
  };
  const card = await device.read(false, 'tree');
  assert.equal(card.timings.treeRetries, 1);
  assert.match(card.warning, /WebView exposed no controls/);
  assert.doesNotMatch(card.tree, /10:0|notification/);
});

test('an Android launcher freeze is distinct from an unresponsive app under test', async () => {
  for (const pkg of ['com.google.android.apps.nexuslauncher', 'org.example.probe']) {
    const lab = new Lab({ native: ['android:emulator-5554:org.example.probe'] });
    const d = lab.native[0];
    d.open = async () => {};
    d.read = async () => ({ id: 'android' });
    let attempts = 0;
    d.act = async () => {
      attempts++;
      throw Error(
        'Error (COMMAND_FAILED): Android system dialog is blocking press: Application Not Responding: ' +
          pkg +
          ' (package ' +
          pkg +
          '). May have reached the device. Next: Run snapshot.',
      );
    };
    const state = await lab.run({
      op: 'open',
      flow: { steps: [{ action: 'click', target: 'android', text: 'Next' }] },
    });
    const card = state.cards[0];
    const cause = pkg === d.app ? 'appUnresponsive' : 'externalAppUnresponsive';
    assert.equal(card.errorInfo.cause, cause);
    assert.equal(card.errorInfo.blockingPackage, pkg);
    assert.equal(state.history[1].events[0].cause, cause);
    assert.match(state.coverage[0].unchecked[0].reason, /input may have landed/i);
    assert.equal(attempts, 1);
  }
});

test('Android reports when the launcher or a system picker has focus after a tap', async () => {
  const { device } = android();
  const run = device.adb;
  let focus;
  device.adb = async (...args) => (args[1] === 'window' ? { stdout: focus } : run(...args));
  for (const pkg of ['com.google.android.apps.nexuslauncher', 'com.android.documentsui', device.app]) {
    focus = '  mCurrentFocus=Window{7a9a u0 ' + pkg + '/.MainActivity}';
    const card = await device.read(false, 'image');
    assert.equal(card.environment.foregroundPackage, pkg);
    assert.equal(card.environment.appFocused, pkg === device.app);
    assert.equal(card.warning.includes('has focus'), pkg !== device.app);
  }
  focus = 'mCurrentFocus=null';
  const card = await device.read(false, 'image');
  assert.equal(card.environment.appFocused, undefined);
  assert.doesNotMatch(card.warning, /has focus/);
});
