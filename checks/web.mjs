import assert from 'node:assert/strict';
import { Lab } from '../lib/lab.js';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';

// Use Screenlab's real standalone replay as a deterministic web integration target.
const site = createServer(async (req, res) => {
  const path = req.url === '/' ? 'index.html' : req.url.slice(1);
  if (
    !/^(index\.html|player\.(css|js)|frames\/(before|after)-(phone|tablet|laptop|ios|android)\.png)$/.test(
      path,
    )
  ) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader(
    'Content-Type',
    { html: 'text/html', css: 'text/css', js: 'application/javascript', png: 'image/png' }[
      path.split('.').pop()
    ],
  );
  res.end(await readFile(new URL('../docs/' + path, import.meta.url)));
});
site.listen(0, '127.0.0.1');
await once(site, 'listening');
const lab = new Lab({ engine: process.argv[2] });
try {
  const flow = {
    url: 'http://127.0.0.1:' + site.address().port,
    steps: [
      { action: 'click', text: 'Web journey' },
      { action: 'click', text: 'After' },
      { action: 'expect', selector: '#outcome:has-text("3 passed")' },
    ],
  };
  const state = await lab.run({ op: 'open', flow });
  for (const card of state.cards) {
    assert.ifError(card.error);
    assert.ok(card.tree.includes('3 passed') && card.image);
    console.log(state.engine, card.id, card.width, card.height, card.metrics.excess);
    assert.ok(card.metrics.excess <= 1);
  }
  assert.equal(state.cards.length, 3);
} finally {
  await lab.close();
  site.close();
}
