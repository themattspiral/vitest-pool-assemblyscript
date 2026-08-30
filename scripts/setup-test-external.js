/**
 * Setup script for external (tarball) package testing.
 *
 * Prepares a sibling directory with an installed copy of the packed tarball,
 * so that tests run against the package exactly as a consumer would install it.
 *
 * Assumes the project has already been built (npm run build) before running.
 *
 * Steps:
 * 1. Clean any previous external test directory
 * 2. Copy test-external/ to the sibling directory
 * 3. Pack the tarball into the sibling directory
 * 4. Install the tarball in the sibling directory
 *
 * Cross-platform: uses Node.js fs APIs instead of shell commands.
 */

import { execSync } from 'child_process';
import { resolve, dirname, join, delimiter, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpSync, rmSync, existsSync, readFileSync } from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, '..');

const VITEST_VERSION = process.env.VITEST_VERSION || '5';
const EXTERNAL_SOURCE_DIRNAME = VITEST_VERSION === '3'
  ? `test-external-v3`
  : VITEST_VERSION === '4'
    ? `test-external-v4`
    : 'test-external';
const EXTERNAL_SOURCE_DIR = join(PROJECT_ROOT, EXTERNAL_SOURCE_DIRNAME);
const EXTERNAL_DIR_NAME = 'vitest-pool-assemblyscript-test-external';
const EXTERNAL_DIR = resolve(PROJECT_ROOT, '..', EXTERNAL_DIR_NAME);

/** Derive the tarball filename from package.json name and version. */
function getTarballFilename() {
  const packageJson = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8'));
  // npm pack produces: <name>-<version>.tgz (scoped packages replace / with -)
  const safeName = packageJson.name.replace('@', '').replace('/', '-');
  return `${safeName}-${packageJson.version}.tgz`;
}

/** Minimum npm major for the external install: npm >=12 blocks un-approved install scripts by default. */
const INSTALL_NPM_MIN_MAJOR = 12;

/**
 * PATH for the external *install* (step 4) with the local node_modules/.bin removed.
 *
 * `npm run` prepends node_modules/.bin to PATH, and @semantic-release/npm places a pinned older
 * npm there — so a bare `npm install` (and `process.env.npm_execpath`, which points at that
 * bundled npm when nested under `npm run`) would run the old npm, not the one a consumer uses.
 * Dropping node_modules/.bin lets bare `npm` resolve to the globally-installed npm instead
 * (provisioned to >= INSTALL_NPM_MIN_MAJOR in CI; already current locally). The install is where
 * npm's install-script / security policy applies (npm >=12 blocks un-approved dependency install
 * scripts by default), and confirming the packed package installs cleanly under modern npm — the
 * native addon loading from its shipped prebuild rather than an install-time build — is the whole
 * point of the external test.
 *
 * npm pack (step 3) deliberately keeps node_modules/.bin on PATH: it must run under the npm that
 * @semantic-release/npm uses to pack and publish the real published artifact.
 */
const INSTALL_PATH = (process.env.PATH || '')
  .split(delimiter)
  .filter((entry) => !entry.includes(`node_modules${sep}.bin`))
  .join(delimiter);

// Step 1: Clean previous external test directory
console.log(`Step 1: Cleaning previous external directory...`);
if (existsSync(EXTERNAL_DIR)) {
  rmSync(EXTERNAL_DIR, { recursive: true, force: true });
  console.log(`  Removed ${EXTERNAL_DIR}`);
} else {
  console.log('  Nothing to clean');
}

// Step 2: Copy test-external/ to sibling directory
console.log('');
console.log(`Step 2: Copying ${EXTERNAL_SOURCE_DIRNAME}/ to sibling directory...`);
cpSync(EXTERNAL_SOURCE_DIR, EXTERNAL_DIR, { recursive: true });
console.log(`  Copied to ${EXTERNAL_DIR}`);

// Step 3: Pack the tarball into the external directory
console.log('');
console.log('Step 3: Packing tarball...');
execSync(`npm pack --pack-destination "${EXTERNAL_DIR}"`, {
  cwd: PROJECT_ROOT,
  stdio: 'inherit',
});

// Step 4: Install the tarball in the external directory
const tarballFilename = getTarballFilename();
const tarballPath = join(EXTERNAL_DIR, tarballFilename);

if (!existsSync(tarballPath)) {
  console.error(`Expected tarball not found: ${tarballPath}`);
  process.exit(1);
}

console.log('');
console.log(`Step 4: Installing tarball and all dependencies in external directory...`);
const installEnv = { ...process.env, PATH: INSTALL_PATH };
const installNpmVersion = execSync('npm --version', { env: installEnv, encoding: 'utf8' }).trim();
if (Number(installNpmVersion.split('.')[0]) < INSTALL_NPM_MIN_MAJOR) {
  console.error(
    `External install requires npm >= ${INSTALL_NPM_MIN_MAJOR} (found ${installNpmVersion}). ` +
    `Install it globally (e.g. \`npm i -g npm@${INSTALL_NPM_MIN_MAJOR}\`) and re-run.`,
  );
  process.exit(1);
}
console.log(`  Using global npm ${installNpmVersion} (validates a modern-npm consumer install)`);
execSync(`npm install "${tarballFilename}"`, {
  cwd: EXTERNAL_DIR,  // we running in the external project here
  stdio: 'inherit',
  env: installEnv,
});

console.log('');
console.log('External test environment ready.');
console.log(`  Vitest version: ${VITEST_VERSION}`);
console.log(`  Template: ${EXTERNAL_SOURCE_DIRNAME}/`);
console.log(`  Directory: ${EXTERNAL_DIR}`);
console.log(`  Tarball: ${tarballFilename}`);
