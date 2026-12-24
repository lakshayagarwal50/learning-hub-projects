// Starts the real program, as a process of its own.
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const file = path.join(import.meta.dirname, '../src/server.js');

export function start(t, env) {
  const child = spawn(process.execPath, [file], { env: { ...process.env, ...env } });
  t.after(() => child.kill('SIGKILL'));
  return child;
}

export async function portOf(child) {
  const [line] = await once(child.stdout, 'data');
  return Number(String(line).match(/:(\d+)\s*$/)[1]);
}
