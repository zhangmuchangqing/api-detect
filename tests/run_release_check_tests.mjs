import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checker = resolve(root, 'scripts/check-release.mjs');
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const currentTag = 'v' + version;
const otherTag = 'v' + version.replace(/\d+$/, patch => String(BigInt(patch) + 1n));
const cases = [
  { name: '本地运行只校验包版本和更新日志', ref: {}, args: [], expected: 0 },
  { name: 'main 分支不作为发布标签', ref: { GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'main' }, args: [], expected: 0 },
  { name: 'PR merge ref 不作为发布标签', ref: { GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: '17/merge' }, args: [], expected: 0 },
  { name: '匹配的正式标签通过', ref: { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: currentTag }, args: [], expected: 0 },
  { name: '不匹配的正式标签拒绝', ref: { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: otherTag }, args: [], expected: 1 },
  { name: '显式匹配标签通过', ref: { GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'main' }, args: ['--tag', currentTag], expected: 0 },
  { name: '显式不匹配标签仍拒绝', ref: { GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'main' }, args: ['--tag', otherTag], expected: 1 },
  { name: '标签事件缺少名称时拒绝', ref: { GITHUB_REF_TYPE: 'tag' }, args: [], expected: 1 },
  { name: '显式标签缺少值时拒绝', ref: {}, args: ['--tag'], expected: 1 },
  { name: '标签事件拒绝预发布后缀', ref: { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: currentTag + '-rc.1' }, args: [], expected: 1 },
  { name: '显式参数优先于环境中的旧标签', ref: { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: otherTag }, args: ['--tag', currentTag], expected: 0 },
  { name: '错误的显式标签不能借匹配的环境标签通过', ref: { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: currentTag }, args: ['--tag', otherTag], expected: 1 },
  ...[version, 'v0' + version, currentTag + '+build.1', currentTag + '-beta.1', currentTag + '.0'].map(tag => ({
    name: `拒绝非正式格式 ${tag}`, ref: {}, args: ['--tag', tag], expected: 1, reason: /release tag must use/,
  })),
];

let passed = 0;
for (const test of cases) {
  const env = { ...process.env };
  delete env.GITHUB_REF_TYPE;
  delete env.GITHUB_REF_NAME;
  Object.assign(env, test.ref);
  const result = spawnSync(process.execPath, [checker, ...test.args], {
    cwd: root,
    encoding: 'utf8',
    env,
  });
  assert.equal(result.error, undefined, `${test.name}: failed to start: ${result.error}`);
  assert.equal(result.status, test.expected, `${test.name}: ${result.stdout}${result.stderr}`);
  if (test.expected === 0) assert.doesNotMatch(result.stdout, /null/, `${test.name}: ${result.stdout}`);
  if (test.expected === 1) assert.match(result.stderr, test.reason ?? /Release check failed:/, test.name);
  console.log(`PASS ${test.name}`);
  passed += 1;
}

console.log(`发布检查回归：${passed}/${cases.length} 通过`);
