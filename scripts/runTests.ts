import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

async function find(dir: string, out: string[] = []): Promise<string[]> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await find(full, out);
    else if (/\.test\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function run(file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', file], { stdio: 'inherit' });
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`${file} exited with ${code}`)),
    );
  });
}

async function main(): Promise<void> {
  const files = [...(await find('src')), ...(await find('web'))].sort();
  for (const file of files) await run(file);
  console.log(`tests: ${files.length} files ok`);
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
