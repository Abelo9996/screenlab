import { stripVTControlCharacters } from 'node:util';

export function problem(error, target, step, action, app) {
  const detail = stripVTControlCharacters(String(error.message ?? error))
    .replace(/\[\d+(;\d+)*m/g, '')
    .slice(0, 2400);
  let message = detail.split('\n')[0].trim().slice(0, 220) || 'Screen operation failed';
  let cause = detail.match(/AXe (\w+):/)?.[1] ?? 'driver';
  if (target === 'android' && app) {
    const blockingPackage = detail.match(
      /Android system dialog is blocking [^:\n]+: Application Not Responding: [^\n]*?\(package ([\w.]+)\)/i,
    )?.[1];
    if (blockingPackage) {
      const own = blockingPackage === app;
      cause = own ? 'appUnresponsive' : 'externalAppUnresponsive';
      message =
        (own ? 'The app under test' : 'Another Android app') +
        ' (' +
        blockingPackage +
        ') is unresponsive. Input may have landed. Inspect the screen before retrying.';
      return { message, info: { step, target, cause, action, detail, blockingPackage } };
    }
  }
  if (/strict mode violation|AMBIGUOUS_MATCH/i.test(detail)) {
    cause = 'ambiguous';
    message = 'Multiple controls matched. Narrow the role or selector.';
  } else if (/timeout.*exceeded|timed out/i.test(detail)) {
    cause = 'timeout';
    message = /adb/i.test(detail)
      ? 'Android timed out. Pause unused devices and check the emulator.'
      : 'Timed out waiting for ' + action + '. Check the visible controls and screen state.';
  } else if (/targetCovered|inputIncomplete|targetMissing/.test(cause)) {
    message =
      'AXe ' +
      cause +
      '. Inspect the field and screen before retrying. Use a verified point if necessary.';
  }
  return { message, info: { step, target, cause, action, detail } };
}

// Where a step will land, as fractions of the screen, so the live view can point at it.
export function aimed(step, card) {
  if (!card?.width || !card.height) return;
  const part = (x, y) => [x / card.width, y / card.height];
  if (step.x != null && step.y != null) {
    const [x, y] = part(step.x, step.y);
    if (step.endX == null) return { x, y };
    const [endX, endY] = part(step.endX, step.endY);
    return { x, y, endX, endY };
  }
  if (!step.text || card.coordinateUnit === 'css-pixels') return;
  for (const line of (card.tree || '').split('\n')) {
    if (!line.startsWith('{') || !line.includes(JSON.stringify(step.text).slice(1, -1))) continue;
    try {
      const { label, placeholder, frame } = JSON.parse(line);
      if (frame?.width && (label === step.text || placeholder === step.text)) {
        const [x, y] = part(frame.x + frame.width / 2, frame.y + frame.height / 2);
        return { x, y };
      }
    } catch {}
  }
}

export function unit(device) {
  return device.axe ? 'points' : device.spec ? 'css-pixels' : 'pixels';
}

export function resolveStep(s, device, card) {
  const step = { ...s };
  if (s.labels && Object.hasOwn(s.labels, device.id)) step.text = s.labels[device.id];
  if (device.axe && s.iosPoint) {
    const { x, y } = s.iosPoint;
    if (!(x < card?.width && y < card?.height))
      throw Error('Choose a verified iosPoint inside the screen');
  }
  if (s.unit === 'fraction') {
    if (!card?.width || !card?.height) throw Error('Refresh the target to obtain its dimensions first');
    for (const key of ['x', 'y', 'endX', 'endY']) {
      if (step[key] == null) continue;
      const size = /x$/i.test(key) ? card.width : card.height;
      step[key] = Math.min(size - 1, Math.floor(size * step[key]));
    }
    delete step.unit;
  }
  return step;
}

function comparable(tree) {
  // Fresh native snapshots may mint different refs for unchanged controls.
  return tree.replace(/"ref":"[ew]\d+",?/g, '');
}
export function tapResult(before, after) {
  if (!before?.image || !after?.image) return {};
  const changed =
    before.image !== after.image ||
    (before.tree !== undefined &&
      after.tree !== undefined &&
      comparable(before.tree) !== comparable(after.tree));
  return changed
    ? { changed }
    : { changed, changeWarning: 'No visible change after input. Verify the result before continuing.' };
}
