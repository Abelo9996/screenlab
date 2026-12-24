// Avoid echoing field values, app identifiers, URLs or device IDs in public CI reports.
function xml(value) {
  return String(value)
    .replace(/[^\u0020-\u007e]/g, ' ')
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}
export function junit(state, strict = false) {
  const cases = [];
  function record(id, name, problem) {
    cases.push({ id, name, problem });
  }
  state.history.forEach(({ action, events }, index) => {
    for (const { id, error, overflow, status } of events) {
      const problem =
        status === 'not testable here' || error === 'Skipped after earlier failure'
          ? 'skipped'
          : error
            ? 'Interaction failed. See local report.json.'
            : strict && overflow > 1
              ? 'Horizontal overflow of ' + overflow + ' CSS px'
              : null;
      record(id, index + ' ' + action, problem);
    }
  });
  // Capture failures from a refresh even when the refresh was not a recorded step.
  for (const c of state.cards)
    if ((c.error || c.refreshError) && !cases.some((t) => t.id === c.id && t.problem))
      record(c.id, 'capture', 'Capture failed. See local report.json.');
  if (state.scan) {
    for (const m of state.scan.measurements)
      record(
        state.scan.id,
        'scan ' + m.width + ' px',
        strict && m.excess > 1 ? 'Horizontal overflow of ' + m.excess + ' CSS px' : null,
      );
  }
  const skipped = cases.filter((t) => t.problem === 'skipped').length;
  const failures = cases.filter((t) => t.problem).length - skipped;
  const rows = cases.map(({ id, name, problem }) => {
    const result =
      problem === 'skipped' ? '<skipped/>' : problem ? '<failure message="' + xml(problem) + '"/>' : '';
    return (
      '  <testcase classname="screenlab.' +
      xml(id) +
      '" name="' +
      xml(name) +
      '">' +
      result +
      '</testcase>'
    );
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="Screenlab" tests="' +
      cases.length +
      '" failures="' +
      failures +
      '" skipped="' +
      skipped +
      '" errors="0">',
    ...rows,
    '</testsuite>',
    '',
  ].join('\n');
}
