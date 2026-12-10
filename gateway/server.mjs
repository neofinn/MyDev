import http from 'node:http';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const port = Number(process.env.PORT ?? 8787);
const token = process.env.ENVIRONMENT_GATEWAY_TOKEN;
const image = process.env.WORKSPACE_IMAGE ?? 'workbench-workspace:latest';
if (!token || token.length < 32) throw new Error('Set ENVIRONMENT_GATEWAY_TOKEN to a random value of at least 32 characters');

function docker(args, { timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    let stdout = '', stderr = '';
    child.stdout.on('data', (chunk) => stdout += chunk.toString());
    child.stderr.on('data', (chunk) => stderr += chunk.toString());
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
    child.on('error', reject);
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve({ stdout: stdout.trim(), stderr: stderr.trim() }) : reject(new Error(stderr.trim() || `docker exited ${code}`)); });
  });
}
async function body(req) {
  let data = '';
  for await (const chunk of req) { data += chunk; if (data.length > 1024 * 64) throw new Error('Request too large'); }
  return data ? JSON.parse(data) : {};
}
function reply(res, status, data) { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); }
function runId(value) { return /^[a-zA-Z0-9_-]{1,48}$/.test(value ?? '') ? value : null; }

const server = http.createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') return reply(res, 200, { status: 'ok' });
  if (req.headers.authorization !== `Bearer ${token}`) return reply(res, 401, { error: 'Unauthorized' });
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname === '/v1/environments' && req.method === 'POST') {
      const input = await body(req); const id = runId(input.id) ?? randomUUID();
      const name = `workbench-${id}`; const volume = `${name}-data`;
      await docker(['volume', 'create', volume]);
      await docker(['run', '-d', '--name', name, '--label', 'workbench.managed=true', '--label', `workbench.environment=${id}`, '--cpus', '2', '--memory', '4g', '--pids-limit', '256', '--security-opt', 'no-new-privileges', '--cap-drop', 'ALL', '--tmpfs', '/tmp:rw,noexec,nosuid,size=256m', '--mount', `type=volume,src=${volume},dst=/workspace`, '--workdir', '/workspace', image, 'sleep', 'infinity']);
      return reply(res, 201, { id, name, status: 'running' });
    }
    const match = url.pathname.match(/^\/v1\/environments\/([a-zA-Z0-9_-]{1,48})(?:\/(command|clone))?$/);
    if (!match) return reply(res, 404, { error: 'Not found' });
    const id = runId(match[1]); if (!id) return reply(res, 400, { error: 'Invalid environment id' });
    const name = `workbench-${id}`;
    if (!match[2] && req.method === 'GET') {
      const result = await docker(['inspect', '--format', '{{.State.Status}}', name]);
      return reply(res, 200, { id, status: result.stdout });
    }
    if (!match[2] && req.method === 'DELETE') {
      await docker(['rm', '-f', name]); await docker(['volume', 'rm', `${name}-data`]);
      return reply(res, 200, { id, status: 'deleted' });
    }
    if (match[2] === 'command' && req.method === 'POST') {
      const input = await body(req); if (typeof input.command !== 'string' || input.command.length > 8000) return reply(res, 400, { error: 'Command must be a string up to 8000 characters' });
      const result = await docker(['exec', name, 'sh', '-lc', input.command], { timeout: 5 * 60_000 });
      return reply(res, 200, { stdout: result.stdout, stderr: result.stderr, exitCode: 0 });
    }
    if (match[2] === 'clone' && req.method === 'POST') {
      const input = await body(req);
      let repo; try { repo = new URL(input.repository); } catch { return reply(res, 400, { error: 'Invalid repository URL' }); }
      if (repo.protocol !== 'https:' || repo.hostname !== 'github.com' || repo.username || repo.password || repo.search || repo.hash || !/^[\w.-]+\/[\w.-]+(?:\.git)?$/.test(repo.pathname.slice(1))) return reply(res, 400, { error: 'Only credential-free HTTPS GitHub repository URLs are supported' });
      const safeRepository = `https://github.com/${repo.pathname.slice(1)}`;
      const result = await docker(['exec', name, 'sh', '-lc', `git clone -- '${safeRepository}' /workspace/repository`], { timeout: 10 * 60_000 });
      return reply(res, 200, { stdout: result.stdout, stderr: result.stderr, path: '/workspace/repository' });
    }
    return reply(res, 405, { error: 'Method not allowed' });
  } catch (error) { return reply(res, 500, { error: error instanceof Error ? error.message : 'Gateway error' }); }
});
server.listen(port, '0.0.0.0', () => console.log(`Environment gateway listening on ${port}`));
