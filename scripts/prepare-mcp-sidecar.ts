import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(scriptDir, '..');
const tauriRoot = join(appRoot, 'src-tauri');

function resolveHostTargetTriple(): string {
  const result = spawnSync('rustc', ['-vV'], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(
      `Failed to detect Rust host target triple: ${result.stderr || 'rustc exited with non-zero status'}`,
    );
  }
  const hostLine = result.stdout
    .split(/\r?\n/)
    .find((line) => line.startsWith('host:'));
  const triple = hostLine?.slice('host:'.length).trim();
  if (!triple) {
    throw new Error('Could not parse host target triple from `rustc -vV`.');
  }
  return triple;
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const isDebug = args.has('--debug') || process.env.TAURI_ENV_DEBUG === 'true';
  const profile = isDebug ? 'debug' : 'release';
  const envTargetTriple = process.env.TAURI_ENV_TARGET_TRIPLE?.trim();
  const targetTriple = envTargetTriple || resolveHostTargetTriple();
  const isWindows = targetTriple.includes('windows');
  const ext = isWindows ? '.exe' : '';

  const cargoArgs = [
    'build',
    '--manifest-path',
    join(tauriRoot, 'Cargo.toml'),
    '--bin',
    'fetchx-mcp',
  ];
  if (!isDebug) {
    cargoArgs.push('--release');
  }
  if (envTargetTriple) {
    cargoArgs.push('--target', envTargetTriple);
  }

  const binariesDir = join(tauriRoot, 'binaries');
  mkdirSync(binariesDir, { recursive: true });
  const destinationBinary = join(
    binariesDir,
    `fetchx-mcp-${targetTriple}${ext}`,
  );
  // tauri-build validates externalBin paths during build.rs even when building fetchx-mcp itself.
  const createdPlaceholder = !existsSync(destinationBinary);
  if (createdPlaceholder) {
    writeFileSync(destinationBinary, '');
  }

  const buildResult = spawnSync('cargo', cargoArgs, {
    cwd: appRoot,
    stdio: 'inherit',
  });
  if (buildResult.status !== 0) {
    if (createdPlaceholder) {
      rmSync(destinationBinary, { force: true });
    }
    throw new Error(
      `cargo build for fetchx-mcp failed with exit code ${buildResult.status ?? 1}.`,
    );
  }

  const sourceBinary = envTargetTriple
    ? join(tauriRoot, 'target', envTargetTriple, profile, `fetchx-mcp${ext}`)
    : join(tauriRoot, 'target', profile, `fetchx-mcp${ext}`);

  if (!existsSync(sourceBinary)) {
    if (createdPlaceholder) {
      rmSync(destinationBinary, { force: true });
    }
    throw new Error(`Built fetchx-mcp binary not found at ${sourceBinary}.`);
  }

  copyFileSync(sourceBinary, destinationBinary);
  if (!isWindows) {
    chmodSync(destinationBinary, 0o755);
  }
}

main();
