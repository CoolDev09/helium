// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
'use strict';

// One-time migration from Windows request 8, part03. Re-save both trees
// normally in the new run. Later stages still require same-commit manifests.
const {execFileSync} = require('node:child_process');
const {promises: fs} = require('node:fs');
const {createRequire} = require('node:module');
const {join, resolve} = require('node:path');
const {restore} = require('./checkpoint.cjs');
const pins = require('./recovery.json');
const root = resolve(__dirname, '../../..');
const git = (...args) => execFileSync('git', args, {cwd:root,encoding:'utf8'});
const newPatch = 'patches/helium/settings/assistant-preferences.patch';
const patches = [
  'patches/helium/core/ask-chatgpt.patch',
  'patches/helium/core/search/enter-search-shortcuts.patch',
  'patches/helium/ui/location-bar.patch'
];
const copied = [
  ...['actions','core','home','native','panel','providers','snip'].map(
    name => 'chromium/chrome/browser/resources/helium_assistant/' + name + '.js'),
  'chromium/chrome/browser/resources/helium_assistant/snip.html',
  'chromium/chrome/browser/resources/helium_assistant/ui.css',
  ...['html','ts'].map(ext =>
    'chromium/chrome/browser/resources/settings/appearance_page/appearance_behavior_page.' + ext),
  'chromium/chrome/browser/ui/views/frame/helium_assistant.cc'
];
const read = path => fs.readFile(join(root,path),'utf8');
const old = path => git('show',pins.commit + ':' + path);

function eligible() {
  const names = git('diff','--no-renames','--name-only','-z',pins.commit,'HEAD')
    .split('\0').filter(Boolean);
  const expected = new Set([...copied, ...patches, newPatch, 'patches/series']);
  for (const name of names) {
    if (name.startsWith('.github/') || name.startsWith('devutils/tests/') ||
        name === 'windows-build.txt') continue;
    if (!expected.delete(name)) return false;
  }
  return !expected.size;
}

// Only replay changes to existing hunks with the same preimage. Unchanged
// Chromium sources keep their timestamps and the compiler's dependency log.
function hunks(patch) {
  let name, current;
  const out = [];
  for (const line of patch.split('\n')) {
    if (line.startsWith('--- a/')) {
      name = line.slice(6);
      if (!/^(chrome\/browser\/)[\w/.]+$/.test(name) || name.includes('..')) throw Error('Bad source path');
      current = null;
    } else if (line.startsWith('@@ ')) {
      current = {name, before:'',after:''};
      out.push(current);
    } else if (line && current) {
      if (!' +-'.includes(line[0])) throw Error('Unsupported patch line');
      if (line[0] !== '+') current.before += line.slice(1)+'\n';
      if (line[0] !== '-') current.after += line.slice(1)+'\n';
    }
  }
  return out;
}

async function repair(src) {
  const added = newPatch.slice('patches/'.length);
  if (await read('patches/series') !== old('patches/series').replace(
    'helium/core/ask-chatgpt.patch',added+'\nhelium/core/ask-chatgpt.patch')) throw Error('Series mismatch');
  for (const path of [...patches,newPatch]) {
    const next = hunks(await read(path));
    const previous = path === newPatch ? next : hunks(old(path));
    if (!next.length || next.length !== previous.length) throw Error('Hunk mismatch: '+path);
    for (const [i,h] of next.entries()) {
      const a = previous[i];
      // The crash fix needs five extra context lines before the old hook.
      const dispatcher = '}\n\nvoid RenderViewContextMenu::ExecuteCommand(int id, int event_flags) {\n' +
        '  RenderViewContextMenuBase::ExecuteCommand(id, event_flags);\n  if (command_executed_) {\n';
      const prefix = h.name.endsWith('/render_view_context_menu.cc') &&
        h.before === dispatcher + a.before ? dispatcher : '';
      if (h.name !== a.name || h.before !== prefix + a.before) throw Error('Preimage mismatch: '+path);
      const from = path === newPatch ? h.before : prefix + a.after;
      if (from === h.after) continue;
      const filename = join(src,h.name);
      const text = await fs.readFile(filename,'utf8');
      const parts = text.split(from);
      if (parts.length !== 2) throw Error('Ambiguous hunk in '+h.name);
      await fs.writeFile(filename,parts.join(h.after));
      console.log('Applied verified hunk to', h.name);
    }
  }
  for (const path of copied) {
    const target = join(src,path.slice('chromium/'.length));
    if (await fs.readFile(target,'utf8') !== old(path)) throw Error('Prepared file differs: '+path);
    await fs.writeFile(target,await read(path));
    console.log('Updated',path);
  }
  await fs.rm(join(src,'out/Default/helium-native-priority-complete'),{force:true});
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
  if (env.HE_ROOT !== 'D:\\he' || env.GITHUB_REPOSITORY !== 'CoolDev09/helium' ||
      !env.RECOVERY_TOKEN || !eligible()) {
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
  console.log('Verified source and part03 output from run %d. Rebuilding repaired files.', pins.run);
}

module.exports = {eligible, repair, recover, hunks};
if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
