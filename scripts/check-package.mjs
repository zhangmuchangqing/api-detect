import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, isAbsolute } from 'node:path';
import process from 'node:process';

const root = process.cwd();
const fail = (message) => {
  console.error(`Package check failed: ${message}`);
  process.exitCode = 1;
};
const manifestPath = resolve(root, 'package.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

if (manifest.private === true) fail('package.json still sets private: true');
if (manifest.name !== 'dsh-api-detect') fail(`unexpected package name: ${manifest.name}`);
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(manifest.version)) fail(`version must be a stable SemVer triplet, got ${manifest.version}`);
if (manifest.license !== 'MIT') fail('MIT license declaration is missing');
if (manifest.engines?.node !== '>=20') fail('engines.node must remain >=20');
if (typeof manifest.engines?.dsh !== 'string' || !manifest.engines.dsh.trim()) {
  fail('top-level engines.dsh compatibility range is required by the Host');
}
if (manifest.dsh?.bundle?.patch !== './cordis.patch.yml') fail('DSH bundle patch declaration is missing');
if (!manifest.exports?.['./locale/*.json']) fail('locale JSON export is missing');

const screenshotsPath = resolve(root, 'screenshots.json');
let screenshots = [];
try {
  screenshots = JSON.parse(readFileSync(screenshotsPath, 'utf8'));
  if (!Array.isArray(screenshots) || screenshots.some((item) => typeof item !== 'string')) {
    throw new Error('expected an array of package-relative paths');
  }
} catch (error) {
  fail(`screenshots.json is invalid: ${error.message}`);
}

const requiredFiles = [
  'package.json',
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
  'cordis.patch.yml',
  'icon.svg',
  'screenshots.json',
  'docs/verified-provider.md',
  'docs/releasing.md',
  'lib/index.js',
  'lib/client.js',
  'lib/probe-core.js',
  'lib/model-selection.js',
  'lib/probe-report.js',
  'lib/probe-sampling.js',
  'lib/probe-transport.js',
  'lib/registration.js',
  'lib/provider-host.js',
  'locale/zh.json',
  'locale/en.json',
  ...screenshots,
];
for (const file of requiredFiles) {
  if (isAbsolute(file) || file.split(/[\\/]/).includes('..')) {
    fail(`package path escapes the project root: ${file}`);
    continue;
  }
  if (!existsSync(resolve(root, file))) fail(`required project file is missing: ${file}`);
}

const npmCli = process.env.npm_execpath;
if (!npmCli) {
  fail('run this check with `npm run check:package` so it can use the active npm CLI');
} else {
  const packed = spawnSync(process.execPath, [npmCli, 'pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (packed.error || packed.status !== 0) {
    fail(`npm pack --dry-run failed: ${packed.error?.message ?? packed.stderr}`);
  } else {
    let packResult;
    try {
      packResult = JSON.parse(packed.stdout)[0];
    } catch (error) {
      fail(`could not parse npm pack file list: ${error.message}`);
    }
    if (packResult) {
      const packedFiles = new Set(packResult.files.map(({ path }) => path.replaceAll('\\', '/')));
      for (const file of requiredFiles) {
        if (!packedFiles.has(file)) fail(`required file is not included in npm package: ${file}`);
      }
      for (const filename of packedFiles) {
        if (filename.startsWith('.dsh/') || filename.startsWith('.evidence/') || filename.startsWith('.session-recovery/')) {
          fail(`local DSH data must not be published: ${filename}`);
        }
        if (/(^|\/)(?:\.env(?:\..*)?|\.npmrc)$|\.(?:pem|key|pfx|p12)$/i.test(filename)) {
          fail(`credential or certificate file must not be published: ${filename}`);
        }
        if (filename.endsWith('.tgz') || filename.endsWith('.zip')) fail(`release archive must not be nested in the package: ${filename}`);
      }
      const missingScreenshot = screenshots.find((file) => !packedFiles.has(file));
      if (missingScreenshot) fail(`screenshot reference is not packed: ${missingScreenshot}`);
      if (process.exitCode !== 1) {
        console.log(`Package check passed: ${manifest.name}@${manifest.version}, ${packedFiles.size} files.`);
      }
    }
  }
}

if (process.exitCode === 1) process.exit(1);
