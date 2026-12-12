import { z } from 'zod';
import { discover } from './devices.js';

const selection = z
  .array(
    z.strictObject({
      platform: z.enum(['ios', 'android']),
      preview: z.boolean().optional(),
      device: z
        .string()
        .regex(/^[\w.][\w.:-]*$/)
        .max(200),
      app: z
        .string()
        .regex(/^[A-Za-z][\w-]*(?:\.[\w-]+)+$/)
        .max(255),
    }),
  )
  .max(2);

export async function targets(input, lookup = discover) {
  const selected = selection.parse(input);
  if (!selected.length) return [];
  if (new Set(selected.map((s) => s.platform)).size !== selected.length)
    throw Error('Choose one device per native platform.');
  const available = await lookup();
  return selected.map(({ platform, device, app, preview }) => {
    if (!available[platform].devices.some((d) => d.id === device && d.connected))
      throw Error(
        'The selected ' + platform + ' device is no longer connected. Refresh the device list.',
      );
    if (preview && platform !== 'ios') throw Error('Preview is for iOS Simulator only');
    return [preview ? 'ios-preview' : platform, device, app].join(':');
  });
}
