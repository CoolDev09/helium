// Copyright 2026 Helium fork contributors.
// Distributed under the terms of the GPL-3.0 license.
'use strict';

const {spawn} = require('node:child_process');
const {createHash, randomUUID} = require('node:crypto');
const {createReadStream, promises: fs} = require('node:fs');
const {createRequire} = require('node:module');
const {join, resolve} = require('node:path');
const {pipeline} = require('node:stream/promises');
const {setTimeout: sleep} = require('node:timers/promises');
const zlib = require('node:zlib');

const block = 1024 * 1024;
const maxPart = 512 * block;
const archiver = join(__dirname, 'archive.py');
const hash = () => createHash('sha256');
const tree = kind => {
  if (kind === 'source') return 'src';
  if (kind === 'output') return 'src/out';
  throw new Error('Invalid checkpoint type');
};

// The two actions run on different VMs. Preserve sub-second modification
// times and empty directories, including the hidden Siso and Ninja state.
async function withTar(cwd, target, mode, pipe) {
  const save = mode === 'save';
  const child = spawn(process.platform === 'win32' ? 'python' : 'python3',
    ['-I', archiver, mode, target], {cwd, windowsHide:true,
    stdio: save ? ['ignore','pipe','inherit'] : ['pipe','ignore','inherit']});
  const status = new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error('archive ' + mode + ' failed: ' + (signal || code)));
    });
  });
  const transfer = pipe(save ? child.stdout : child.stdin, status);
  try {
    await Promise.all([status, transfer]);
  } finally {
    if (child.exitCode === null) child.kill();
    // A failed writer can exit while an upload still owns block.bin.
    await Promise.allSettled([status, transfer]);
  }
}

// Hold at most one compressed part on disk. Upload directly from a
// temporary directory outside the build, never the workspace or secrets.
async function save({cwd, temp, kind, commit, upload, limit = maxPart}) {
  const target = tree(kind);
  const parts = [];
  const dir = await fs.mkdtemp(join(temp,'save-'));
  const prefix = kind + '-' + randomUUID();
  const path = join(dir, 'block.bin');
  let file, digest, bytes;
  const finish = async () => {
    await file.close();
    file = null;
    const sha256 = digest.digest('hex');
    const id = await upload(prefix + '-' + parts.length, path, dir);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Missing artifact ID');
    parts.push({id, bytes, sha256});
    console.log('Stored %s part %d (%d bytes)',kind,parts.length,bytes);
    await fs.unlink(path);
  };
  try {
    await withTar(cwd,target,'save', (stream, status) =>
      pipeline(stream, zlib.createZstdCompress({chunkSize:block,
        params:{[zlib.constants.ZSTD_c_compressionLevel]:1}}), async compressed => {
        // Let pipeline tear down the compressor on rejection. An iterator that
        // destroys it first can replace the original upload error with AbortError.
        for await (const chunk of compressed.iterator({destroyOnReturn:false})) {
          let pos = 0;
          while (pos < chunk.length) {
            if (!file) {
              file = await fs.open(path,'wx');
              digest = hash();
              bytes = 0;
            }
            const piece = chunk.subarray(pos,pos + limit - bytes);
            const {bytesWritten} = await file.write(piece);
            if (!bytesWritten) throw new Error('Short checkpoint write');
            digest.update(piece.subarray(0,bytesWritten));
            pos += bytesWritten;
            bytes += bytesWritten;
            if (bytes === limit) await finish();
          }
        }
        // A failed archive writer also ends the stream. Never publish its tail.
        await status;
        if (file) await finish();
      }));
    if (!parts.length) throw new Error('Empty archive');
    return {version:1, kind, commit, parts};
  } finally {
    if (file) await file.close();
    await fs.rm(dir,{recursive:true,force:true});
  }
}

async function checkFile(path, part) {
  if ((await fs.stat(path)).size !== part.bytes) throw new Error('Checkpoint size mismatch');
  const digest = hash();
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  if (digest.digest('hex') !== part.sha256) throw new Error('Checkpoint digest mismatch');
}

async function restore({cwd, temp, kind, commit, download, manifest}) {
  const target = tree(kind);
  if (manifest?.version !== 1 || manifest.kind !== kind || manifest.commit !== commit ||
      !Array.isArray(manifest.parts) || !manifest.parts.length) {
    throw new Error('Missing or incompatible ' + kind + ' checkpoint');
  }
  // Validate every block before decompression. Only consume artifact IDs
  // passed by a successful dependency from this workflow run.
  async function* blocks() {
    for (const part of manifest.parts) {
      if (!Number.isSafeInteger(part.id) || part.id <= 0 || !Number.isSafeInteger(part.bytes) ||
          part.bytes < 1 || part.bytes > maxPart || !/^[0-9a-f]{64}$/.test(part.sha256)) {
        throw new Error('Invalid checkpoint metadata');
      }
      const dir = await fs.mkdtemp(join(temp,'load-'));
      try {
        const path = join(dir, 'block.bin');
        await download(part.id, dir);
        await checkFile(path, part);
        yield* createReadStream(path,{highWaterMark:block});
      } finally {
        await fs.rm(dir,{recursive:true,force:true});
      }
    }
  }
  await withTar(cwd, target, 'restore', stream =>
    pipeline(blocks(), zlib.createZstdDecompress({chunkSize:block}), stream));
  await fs.access(join(cwd,target,kind === 'source' ? 'BUILD.gn' : 'Default/build.ninja'));
  console.log('Verified and restored %s (%d parts)',kind,manifest.parts.length);
}

async function retry(fn) {
  for (let attempt = 1; ; ++attempt) {
    try { return await fn(attempt); }
    catch (error) {
      if (attempt >= 3) throw error;
      console.warn('Transfer attempt %d failed, retrying.',attempt);
      await sleep(attempt * 10000);
    }
  }
}

async function main() {
  // Use the artifact client from the pinned Windows repository lockfile.
  const deps = createRequire(resolve(process.env.RUNNER_TEMP,'he-client/package.json'));
  const core = deps('@actions/core');
  const {DefaultArtifactClient} = deps('@actions/artifact');
  const client = new DefaultArtifactClient();
  const kind = core.getInput('kind',{required:true});
  const mode = core.getInput('mode',{required:true});
  const opts = {
    cwd: join(process.env.HE_ROOT,'build'),
    temp: process.env.HE_TRANSFER,
    kind,
    commit: process.env.GITHUB_SHA,
    upload: (name, path, dir) => retry(async attempt => {
      const result = await client.uploadArtifact(name + '-' + attempt, [path], dir,
        {retentionDays: kind === 'source' ? 10 : 1, compressionLevel:0});
      return result.id;
    }),
    download: (id, dir) => retry(async () => {
      await client.downloadArtifact(id, {path:dir});
    })
  };
  if (core.getBooleanInput('probe')) opts.limit = 256 * 1024;
  if (mode === 'save') {
    const manifest = await save(opts);
    core.setOutput('manifest', JSON.stringify(manifest));
  } else if (mode === 'restore') {
    await restore({...opts,manifest:JSON.parse(core.getInput('manifest',{required:true}))});
  } else {
    throw new Error('Invalid transfer mode');
  }
}

module.exports = {save,restore};
if (require.main === module) main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
