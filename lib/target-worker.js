// Builds and installs one native debug app for the project in the current directory.
// Prints the target spec on the last line so the workspace can attach it.
import { nativeDev } from './project.js';

let owned;
const [platform, live, mode] = process.argv.slice(2);
try {
  const spec = await nativeDev(platform, {
    'allow-multiple': mode === 'multiple',
    onBoot: (id) => (owned = id),
    ...(live ? { 'live-url': live } : {}),
    progress: (m) => console.error('progress ' + m),
  });
  console.log(JSON.stringify({ spec, owned }));
} catch (e) {
  console.log(JSON.stringify({ error: e.message, owned }));
  process.exitCode = 1;
}
