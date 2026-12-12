import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from '../lib/web.js';

test('platform tour and web journey open original captures offline', async (t) => {
  const browser = await launch('chromium');
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(new URL('../docs/index.html', import.meta.url).href);
  for (const id of ['android', 'laptop', 'ios']) {
    await page.click('.' + id);
    await page
      .locator('dialog img')
      .evaluateAll((images) => Promise.all(images.map((img) => img.decode())));
    assert.equal(await page.locator('dialog img').count(), 2);
    await page.keyboard.press('Escape');
  }
  await page.click('#webDemo');
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.click('#before');
    assert.equal(await page.textContent('#verb'), 'click');
    await page.click('#after');
    assert.match(await page.textContent('#outcome'), /3 passed/);
    for (const id of ['phone', 'tablet', 'laptop']) {
      await page.click('.' + id);
      await page
        .locator('dialog img')
        .evaluateAll((images) => Promise.all(images.map((img) => img.decode())));
      assert.equal(await page.locator('dialog img').count(), 2);
      await page.keyboard.press('Escape');
    }
  }
  await page.locator('#scrub').press('Home');
  assert.equal(await page.textContent('#verb'), 'click');
  assert.deepEqual(errors, []);
});
