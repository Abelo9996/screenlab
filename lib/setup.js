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

// Start only the stdio bridge. Listing tools must not claim a port or open a lab.
export async function checkMcp(port) {
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const { send } = await import('./server.js');
  const client = new Client({ name: 'screenlab-check', version: '1' });
  const config = JSON.parse(setup(port).json).mcpServers.screenlab;
  config.args = config.args.filter((a) => a !== '--start');
  try {
    await client.connect(new StdioClientTransport(config));
    const tools = (await client.listTools()).tools.map((t) => t.name);
    const poll = await send(port, { op: 'poll' }).catch(() => null);
    return {
      tools,
      workspace: poll?.service === 'screenlab' ? port : null,
      lastMcpCall: poll?.lastTool ?? null,
    };
  } finally {
    await client.close();
  }
}
