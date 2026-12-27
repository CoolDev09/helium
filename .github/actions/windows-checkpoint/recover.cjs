// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
'use strict';

// One-time migration from Windows request 7, part06. Re-save both trees
// normally in the new run. Later stages still require same-commit manifests.
const {execFileSync} = require('node:child_process');
const {promises: fs} = require('node:fs');
const {createRequire} = require('node:module');
const {join, resolve} = require('node:path');
const {restore} = require('./checkpoint.cjs');
const pins = require('./recovery.json');
const patch = 'patches/helium/ui/ublock-show-in-settings.patch';
const oldCall = 'Manifest::IsUserFacingComponent(';
const newCall = 'Manifest::IsUBlockComponent(';
const files = [
  ['extensions/browser/ui_util.cc', 1],
  ['extensions/browser/api/management/management_api.cc', 2],
  ['chrome/browser/extensions/api/developer_private/extension_info_generator.cc', 1]
];

function eligible(git) {
  if (git('rev-parse', 'HEAD^').trim() !== pins.commit) return false;
  const names = git('diff', '--no-renames', '--name-only', '-z', pins.commit, 'HEAD')
    .split('\0').filter(Boolean);
  if (!names.includes(patch) || names.some(name => name !== patch &&
      !name.startsWith('.github/') && name !== 'devutils/tests/helium_assistant.test.mjs' &&
      name !== 'windows-build.txt')) return false;
  const before = git('show', pins.commit + ':' + patch);
  return before.split(oldCall).length === 5 &&
    before.replaceAll(oldCall, newCall) === git('show', 'HEAD:' + patch);
}

async function repair(src) {
  for (const [name, count] of files) {
    const path = join(src, name);
    const original = await fs.readFile(path, 'latin1');
    if (original.split(oldCall).length !== count + 1) throw Error('Unexpected contents of ' + name);
    await fs.writeFile(path, original.replaceAll(oldCall, newCall), 'latin1');
    console.log('Updated %d call(s) in %s', count, name);
  }
  // Force the new priority list to run on the restored output.
  await fs.rm(join(src,'out/Default/helium-native-priority-complete'), {force:true});
}

async function recover(build, temp, download) {
  // Never expose an incomplete restore to the regular preparation path.
  const cwd = await fs.mkdtemp(join(build, 'recover-'));
  try {
    for (const kind of ['source', 'output']) {
      const manifest = {version:1, kind, commit:pins.commit, parts:pins[kind]};
      await restore({cwd, temp, kind, commit:pins.commit, manifest, download});
    }
    const src = join(cwd, 'src');
    await repair(src);
    await fs.rename(src, join(build, 'src'));
  } finally {
    await fs.rm(cwd, {recursive:true,force:true,maxRetries:3});
  }
}

async function main() {
  const env = process.env;
  const git = (...args) => execFileSync('git', args, {
    cwd: resolve(__dirname, '../../..'), encoding:'utf8'
  });
  if (env.HE_ROOT !== 'D:\\he' || env.GITHUB_REPOSITORY !== 'CoolDev09/helium' ||
      !env.RECOVERY_TOKEN || !eligible(git)) {
    console.log('Use a clean build for this revision or disk.');
    return;
  }
  const deps = createRequire(resolve(env.RUNNER_TEMP,'he-client/package.json'));
  const {DefaultArtifactClient} = deps('@actions/artifact');
  const client = new DefaultArtifactClient();
  const findBy = {workflowRunId:pins.run, repositoryOwner:'CoolDev09',
    repositoryName:'helium', token:env.RECOVERY_TOKEN};
  delete env.RECOVERY_TOKEN;
  const build = join(env.HE_ROOT, 'build');
  try {
    await recover(build, env.HE_TRANSFER, (id, path) =>
      client.downloadArtifact(id, {path, findBy}));
  } catch (error) {
    // If promotion already succeeded we cannot safely prepare over it.
    if (require('node:fs').existsSync(join(build,'src'))) throw error;
    console.warn('::warning::Checkpoint unavailable. Preparing a clean build. ' +
      String(error.message).split('\n')[0]);
    return;
  }
  await fs.appendFile(env.GITHUB_OUTPUT, 'restored=true\n');
  console.log('Verified source and part06 output from run %d. Rebuilding repaired files.', pins.run);
}

module.exports = {eligible, repair, recover};
if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
