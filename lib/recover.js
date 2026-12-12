// A shared step may already have succeeded elsewhere. Preserve those events as
// scoped steps so replay neither loses their work nor repeats a dropped action.
export function recover(lab, target, revision, mode, tap) {
  const card = lab.cards.find((c) => c.id === target);
  const invalid = () => {
    throw Error(
      tap
        ? 'Requires the current revision, a refused iOS click with zero events and a tap inside the screen'
        : 'Check the current revision and choose a failed interaction. Refresh capture failures instead.',
    );
  };
  if (
    !card?.error ||
    revision !== lab.revision ||
    card.launchFailed ||
    card.captureFailed ||
    card.refreshError ||
    lab.history.length !== lab.flow.steps.length + 1
  )
    invalid();
  const index = lab.history.findIndex((h) => h.events.some((e) => e.id === target && e.error));
  if (index < 1) invalid();
  const failure = lab.history[index].events.find((e) => e.id === target);
  const prior = lab.flow.steps[index - 1];
  if (failure.error !== card.error) invalid();
  if (
    tap &&
    (!failure.refused ||
      target !== 'ios' ||
      !card.axe ||
      !card.image ||
      prior.action !== 'click' ||
      tap.target !== target ||
      tap.action !== 'tap' ||
      !(tap.x >= 0 && tap.x < card.width && tap.y >= 0 && tap.y < card.height))
  )
    invalid();
  const steps = lab.flow.steps.slice(0, index - 1),
    history = lab.history.slice(0, index);
  const positions = new Map();
  for (let i = index; i < lab.history.length; i++) {
    const entry = lab.history[i],
      step = lab.flow.steps[i - 1];
    const removed = entry.events.find((e) => e.id === target);
    if (!removed) {
      positions.set(i, history.length);
      history.push(entry);
      steps.push(step);
      continue;
    }
    if (i !== index && removed.error !== 'Skipped after earlier failure') invalid();
    for (const event of entry.events) {
      if (event === removed) continue;
      positions.set(i + ':' + event.id, history.length);
      steps.push({ ...step, target: event.id });
      history.push({ ...entry, events: [event] });
    }
  }
  const replacement = tap ?? (mode === 'retry' ? { ...prior, target } : null);
  if (steps.length + Number(!!replacement) > lab.maxSteps)
    throw Error('Recovery would exceed the journey limit');
  lab.cards = lab.cards.map((c) => {
    if (c === card) return { ...c, error: undefined, errorInfo: undefined };
    if (c.errorInfo?.step >= index) {
      const step = positions.get(c.errorInfo.step) ?? positions.get(c.errorInfo.step + ':' + c.id);
      if (step !== undefined) c = { ...c, errorInfo: { ...c.errorInfo, step } };
    }
    if (c.eventIndex >= index)
      return {
        ...c,
        eventIndex: positions.get(c.eventIndex) ?? positions.get(c.eventIndex + ':' + c.id),
      };
    return c;
  });
  lab.history = history;
  lab.flow = { ...lab.flow, steps };
  delete lab.flow.scan;
  lab.comparison = lab.scan = null;
  lab.recoveries = [
    ...(lab.recoveries ?? []),
    { revision, target, mode, action: prior.action, error: failure.error },
  ].slice(-lab.maxSteps);
  return { replacement, prior, error: failure.error };
}
