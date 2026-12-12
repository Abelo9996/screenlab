import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

export function setup(
  port,
  platform = process.platform,
  exe = process.execPath,
  entry = fileURLToPath(new URL('../bin/screenlab.js', import.meta.url)),
) {
  const args = [entry, 'mcp', '--start', '--port', String(port)];
  const quote = (s) => "'" + s.replaceAll("'", platform === 'win32' ? "''" : "'\\''") + "'";
  const command = [exe, ...args].map(quote).join(' ');
  return {
    shell: platform === 'win32' ? 'PowerShell' : 'Terminal',
    claude: 'claude mcp add --scope local screenlab -- ' + command,
    codex: 'codex mcp add screenlab -- ' + command,
    json: JSON.stringify({ mcpServers: { screenlab: { command: exe, args } } }, null, 2),
  };
}

export function showBrowser(url) {
  const tool =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(tool, args, { stdio: 'ignore' });
  const fallback = () => console.error('Open ' + url + ' in your browser.');
  child.on('error', fallback);
  child.on('exit', (code) => {
    if (code) fallback();
  });
  child.unref();
}
