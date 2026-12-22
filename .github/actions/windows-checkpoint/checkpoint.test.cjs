// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {promises:fs} = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const {randomBytes} = require('node:crypto');
const {save,restore} = require('./checkpoint.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(join(tmpdir(),'he-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const src = join(root,'a','src');
  const cwd = join(root, 'a');
  const dest = join(root,'b');
  const temp = join(root,'temp');
  const out = join(src,'out','Default');
  for (const dir of [src,dest,temp,join(src,'empty')]) await fs.mkdir(dir,{recursive:true});
  await fs.writeFile(join(src,'BUILD.gn'),'source');
  const objects = [];
  const config = {cwd,temp,commit:'commit-a',limit:16384,
    async upload(_,file){
      assert.equal((await fs.readdir(temp)).length,1);
      const block=await fs.readFile(file);
      assert.ok(block.length<=config.limit);
      return objects.push(block);
    },
    async download(id,dir){
      assert.equal((await fs.readdir(temp)).length,1);
      await fs.writeFile(join(dir,'block.bin'),objects[id-1]);
    }};
  return {src,cwd,dest,temp,out,objects,config};
}

test('source first, then only output, exact bytes, empty folders and timestamps',async t=>{
  const {src,dest,temp,out,config}=await fixture(t);
  const blob=randomBytes(352711);
  const path='a long name '+ 'y'.repeat(122) + ' é.txt';
  await fs.writeFile(join(src,path),blob);
  await fs.utimes(join(src,path),1735123456.123,1735123456.123);
  await fs.mkdir(out,{recursive:true});
  await fs.writeFile(join(out,'build.ninja'),'graph');
  await fs.writeFile(join(out,'.siso_deps'),randomBytes(75000));
  const source=await save({...config,kind:'source'});
  assert.ok(source.parts.length>20);
  const output=await save({...config,kind:'output'});
  assert.ok(output.parts.length>=4 && output.parts.length<8);
  await restore({...config,kind:'source',cwd:dest,manifest:source});
  await assert.rejects(fs.access(join(dest,'src','out')), {code:'ENOENT'});
  assert.deepEqual(await fs.readFile(join(dest,'src',path)),blob);
  assert.ok((await fs.stat(join(dest,'src','empty'))).isDirectory());
  const ns=async file=>(await fs.stat(file,{bigint:true})).mtimeNs;
  assert.equal(await ns(join(src,path)),await ns(join(dest,'src',path)));
  await restore({...config,kind:'output',cwd:dest,manifest:output});
  assert.deepEqual(await fs.readFile(join(dest,'src/out/Default/.siso_deps')),
    await fs.readFile(join(out,'.siso_deps')));
  assert.deepEqual(await fs.readdir(temp),[]);
});

test('reject mismatched or corrupted transfers',async t=>{
  const {src,dest,temp,config,objects}=await fixture(t);
  await fs.writeFile(join(src,'foo'),randomBytes(120000));
  const manifest=await save({...config,kind:'source'});
  const opts={...config,cwd:dest,kind:'source',manifest};
  await assert.rejects(restore({...opts,commit:'different'}),/incompatible/);
  await assert.rejects(restore({...opts,kind:'output'}),/incompatible/);
  objects[0][0]^=1;
  await assert.rejects(restore(opts),/digest mismatch/);
  assert.deepEqual(await fs.readdir(temp),[]);
});

test('failed upload cannot emit a valid manifest',async t=>{
  const {src,temp,config}=await fixture(t);
  await fs.writeFile(join(src,'foo'),randomBytes(200000));
  await assert.rejects(save({...config,kind:'source',upload:async()=>{throw Error('offline');}}),/offline/);
  assert.deepEqual(await fs.readdir(temp),[]);
});

test('round trip the Chromium camera app link and a directory link',async t=>{
  const {src,dest,config}=await fixture(t);
  const folder=join('ash','webui','camera_app_ui','resources');
  const base=join(src,folder);
  await fs.mkdir(join(base,'utils'),{recursive:true});
  await fs.writeFile(join(base,'utils','cca.py'),'camera');
  try {
    await fs.symlink(join('utils','cca.py'),join(base,'cca'),'file');
  } catch (error) {
    if (error.code!=='EPERM'||process.env.GITHUB_ACTIONS) throw error;
    return t.skip('Local Windows session lacks symlink privileges');
  }
  await fs.symlink(join(base,'utils'),join(base,'tools'),'dir');
  await fs.symlink(join('..','cca'),join(base,'utils','alias'),'file');
  const opts={...config,kind:'source'};
  const manifest=await save(opts);
  await restore({...opts,cwd:dest,manifest});
  const restored=join(dest,'src',folder);
  assert.ok((await fs.lstat(join(restored,'cca'))).isSymbolicLink());
  assert.ok((await fs.lstat(join(restored,'tools'))).isSymbolicLink());
  await fs.writeFile(join(restored,'utils','cca.py'),'updated');
  assert.equal(await fs.readFile(join(restored,'cca'),'utf8'),'updated');
  assert.equal(await fs.readFile(join(restored,'tools','alias'),'utf8'),'updated');
});

test('output omits runner-local links but retains compiler state and internal links',async t=>{
  const {src,dest,temp,out,config}=await fixture(t);
  await fs.mkdir(out,{recursive:true});
  await fs.writeFile(join(out,'build.ninja'),'graph');
  const deps=randomBytes(23241);
  await fs.writeFile(join(out,'.siso_deps'),deps);
  await fs.symlink('.siso_deps',join(out,'internal'),'file');
  // Like a Siso log pointer, this is outside src and may be on a different drive.
  const runnerLog=process.platform==='win32'
    ? (out[0].toUpperCase()==='C' ? 'D:\\temp\\runner.log' : 'C:\\temp\\runner.log')
    : join(temp,'runner.log');
  await fs.symlink(runnerLog,join(out,'siso.exe.INFO'),'file');
  await fs.symlink(join('..','..','..','local.log'),join(out,'local-link'),'file');
  const opts={...config,kind:'output'};
  const manifest=await save(opts);
  await restore({...opts,cwd:dest,manifest});
  const restored=join(dest,'src','out','Default');
  assert.deepEqual(await fs.readFile(join(restored,'internal')),deps);
  assert.ok((await fs.lstat(join(restored,'internal'))).isSymbolicLink());
  assert.equal(await fs.readFile(join(restored,'build.ninja'),'utf8'),'graph');
  for(const name of ['siso.exe.INFO','local-link']){
    await assert.rejects(fs.lstat(join(restored,name)),{code:'ENOENT'});
  }
  await fs.symlink(runnerLog,join(src,'nonportable'),'file');
  await assert.rejects(save({...config,kind:'source'}),/archive save failed/);
});

test('an aborted source archive does not upload a partial final block',async t=>{
  const {cwd,config,temp,objects}=await fixture(t);
  await assert.rejects(save({...config,cwd,kind:'output'}),/archive save failed/);
  assert.equal(objects.length,0);
  assert.deepEqual(await fs.readdir(temp),[]);
});

test('deep Chromium paths, subsecond timestamps and files over the streaming buffer',async t=>{
  const {src,dest,config}=await fixture(t);
  const folder=join(...Array(12).fill('generated_source_directory'));
  const name=join(folder,'resource.bin');
  const payload=randomBytes(1024*1024+31);
  await fs.mkdir(join(src,folder),{recursive:true});
  await fs.writeFile(join(src,name),payload);
  config.limit=262144;
  const opts={...config,kind:'source'};
  const manifest=await save(opts);
  assert.equal(manifest.parts.length,5);
  await restore({...opts,cwd:dest,manifest});
  assert.deepEqual(await fs.readFile(join(dest,'src',name)),payload);
  for(const file of [folder,name]){
    const original=await fs.stat(join(src,file),{bigint:true});
    const restored=await fs.stat(join(dest,'src',file),{bigint:true});
    assert.equal(restored.mtimeNs,original.mtimeNs,file);
  }
});
