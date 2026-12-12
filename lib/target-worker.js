// Builds and installs one native debug app for the project in the current directory.
// Prints the target spec on the last line so the workspace can attach it.
import { nativeDev } from './project.js';

const [platform, live] = process.argv.slice(2);
try {
  const spec = await nativeDev(platform, {
    ...(live ? { 'live-url': live } : {}),
    progress: (m) => console.error('progress ' + m),
  });
  console.log(JSON.stringify({ spec }));
} catch (e) {
  console.log(JSON.stringify({ error: e.message }));
  process.exitCode = 1;
}
