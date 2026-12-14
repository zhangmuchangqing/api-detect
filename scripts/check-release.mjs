import { readFileSync } from 'node:fs';
import process from 'node:process';

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const changelog = readFileSync('CHANGELOG.md', 'utf8');
const args = process.argv.slice(2);
const tagArg = args.indexOf('--tag');
const tag =
  tagArg >= 0
    ? args[tagArg + 1] ?? ''
    : process.env.GITHUB_REF_TYPE === 'tag'
      ? process.env.GITHUB_REF_NAME ?? ''
      : null;
const fail = (message) => {
  console.error(`Release check failed: ${message}`);
  process.exitCode = 1;
};

if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(manifest.version)) {
  fail(`release version must be a stable SemVer triplet, got ${manifest.version}`);
}
if (tag !== null) {
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag)) {
    fail(`release tag must use vMAJOR.MINOR.PATCH, got ${tag}`);
  } else if (tag !== `v${manifest.version}`) {
    fail(`tag ${tag} does not match package version ${manifest.version}`);
  }
}
const changelogHeading = `## [${manifest.version}]`;
if (!changelog.split(/\r?\n/).some((line) => line === changelogHeading || line.startsWith(`${changelogHeading} `) || line.startsWith(`${changelogHeading} —`))) {
  fail(`CHANGELOG.md has no heading for ${manifest.version}`);
}

if (process.exitCode === 1) process.exit(1);
if (tag === null) {
  console.log(`Release check passed: package ${manifest.version} matches CHANGELOG.md.`);
} else {
  console.log(`Release check passed: ${tag} matches package.json and CHANGELOG.md.`);
}
