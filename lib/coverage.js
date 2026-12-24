// Use the environment at the time of the step. A later refresh can have different settings.
export function coverage(cards, history) {
  return cards.map((card) => {
    const checked = [],
      unchecked = [];
    for (const [step, { action, events }] of history.entries()) {
      const e = events.find((x) => x.id === card.id);
      const item = { step, action, environment: e?.environment, permission: e?.permission };
      if (!e || e.error) unchecked.push({ ...item, reason: e?.error || 'not targeted' });
      else
        checked.push({
          ...item,
          warning: [e.warning, e.changeWarning].filter(Boolean).join(' ') || undefined,
          inputMethod: e.inputMethod,
        });
    }
    if (card.refreshError) unchecked.push({ action: 'refresh', reason: card.refreshError });
    return { id: card.id, environment: card.environment, checked, unchecked };
  });
}
