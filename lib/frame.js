import { PNG } from 'pngjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Shrinks or re-encodes the image in one reply. Stored cards stay full-size PNG, so
// comparisons and the dashboard never see a lossy frame.
export async function reframe(card, { format = 'png', width } = {}, platform = process.platform) {
  if (!card.image || (!width && format === 'png')) return card;
  const pngHeader = Buffer.from(card.image.slice(0, 32), 'base64');
  if (pngHeader.length < 24 || pngHeader.toString('ascii', 1, 4) !== 'PNG')
    throw Error('Expected PNG frame');
  const pixelWidth = pngHeader.readUInt32BE(16),
    pixelHeight = pngHeader.readUInt32BE(20);
  const shrink = width && width < pixelWidth;
  if (!shrink && format === 'png') return card;
  let png = Buffer.from(card.image, 'base64');
  const out = { ...card };
  if (shrink) {
    const ratio = width / pixelWidth;
    out.imageWidth = width;
    out.imageHeight = Math.max(1, Math.round(pixelHeight * ratio));
    // AXe's geometry is always in points. Only the density of a returned image changes.
    if (card.axe) out.scale = width / card.width;
    else {
      out.width = width;
      out.height = out.imageHeight;
      out.scale = (card.scale ?? 1) * ratio;
    }
  }
  if (platform === 'darwin') {
    // sips is native and takes tens of milliseconds; the JS filter is the portable fallback.
    png = await sips(png, format, shrink ? width : undefined);
  } else {
    if (format === 'jpeg')
      throw Error('JPEG frames need macOS for now. Use frame.width to shrink PNGs.');
    png = downscale(PNG.sync.read(png), width);
  }
  if (format === 'jpeg') out.imageType = 'image/jpeg';
  out.image = png.toString('base64');
  return out;
}

// Box filter: averages every source pixel that falls in a target pixel. Sharp enough for UI text.
export function downscale(src, width) {
  const height = Math.max(1, Math.round((src.height * width) / src.width));
  const dst = new PNG({ width, height });
  const fx = src.width / width,
    fy = src.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * fy),
      y1 = Math.max(y0 + 1, Math.floor((y + 1) * fy));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * fx),
        x1 = Math.max(x0 + 1, Math.floor((x + 1) * fx));
      const sum = [0, 0, 0, 0];
      for (let sy = y0; sy < y1; sy++)
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * src.width + sx) * 4;
          for (let c = 0; c < 4; c++) sum[c] += src.data[i + c];
        }
      const n = (y1 - y0) * (x1 - x0),
        o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) dst.data[o + c] = Math.round(sum[c] / n);
    }
  }
  return PNG.sync.write(dst);
}

async function sips(png, format, width) {
  const dir = await mkdtemp(join(tmpdir(), 'screenlab-frame-'));
  const input = join(dir, 'in.png'),
    output = join(dir, format === 'jpeg' ? 'out.jpg' : 'out.png');
  try {
    await writeFile(input, png);
    await promisify(execFile)(
      'sips',
      [
        ...(width ? ['--resampleWidth', String(width)] : []),
        ...(format === 'jpeg' ? ['-s', 'format', 'jpeg', '-s', 'formatOptions', '70'] : []),
        input,
        '--out',
        output,
      ],
      { timeout: 15000 },
    );
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
