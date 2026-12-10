// Build identifier scheme (FR-052): every build carries `version+build.sha[.dirty]`.
//   version : SemVer from the root package.json (changed only by a release)
//   build   : TINDAHANPOS_BUILD_NUMBER from the build machine, or "dev" for local builds
//   sha     : short git commit; ".dirty" when the working tree had uncommitted changes
// Usage: node tools/build-info.ts [outFile]   (default apps/desktop/build-info.json)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface BuildInfo {
  version: string;
  buildNumber: string;
  gitSha: string;
  dirty: boolean;
  buildId: string;
  builtAtUtc: string;
}

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const BUILD_NUMBER = /^(?:dev|\d{1,9})$/;
const SHA = /^[0-9a-f]{7,40}$/;

export function formatBuildId(
  version: string,
  buildNumber: string,
  gitSha: string,
  dirty: boolean,
): string {
  if (!SEMVER.test(version)) throw new Error(`invalid version: ${version}`);
  if (!BUILD_NUMBER.test(buildNumber)) throw new Error(`invalid build number: ${buildNumber}`);
  if (!SHA.test(gitSha)) throw new Error(`invalid git sha: ${gitSha}`);
  return `${version}+${buildNumber}.${gitSha.slice(0, 7)}${dirty ? '.dirty' : ''}`;
}

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
}

export function collectBuildInfo(root: string, env: NodeJS.ProcessEnv, now: Date): BuildInfo {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    version: string;
  };
  const gitSha = git(root, ['rev-parse', '--short=7', 'HEAD']);
  const dirty = git(root, ['status', '--porcelain']).length > 0;
  const buildNumber = env['TINDAHANPOS_BUILD_NUMBER'] ?? 'dev';
  return {
    version: pkg.version,
    buildNumber,
    gitSha,
    dirty,
    buildId: formatBuildId(pkg.version, buildNumber, gitSha, dirty),
    builtAtUtc: now.toISOString(),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const out = process.argv[2] ?? path.join(root, 'apps', 'desktop', 'build-info.json');
  const info = collectBuildInfo(root, process.env, new Date());
  writeFileSync(out, JSON.stringify(info, null, 2) + '\n');
  console.log(info.buildId);
}
