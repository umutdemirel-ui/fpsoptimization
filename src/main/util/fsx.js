'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

let tmpCounter = 0;

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function isDir(p) {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function isFile(p) {
  try {
    return (await fsp.stat(p)).isFile();
  } catch {
    return false;
  }
}

/**
 * Reads a text file and decodes it according to its byte order mark.
 * Returns { text, encoding } where encoding is one of 'utf8', 'utf8-bom', 'utf16le', 'utf16be'.
 */
async function readTextAuto(p) {
  const buf = await fsp.readFile(p);
  return decodeBuffer(buf);
}

function decodeBuffer(buf) {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { text: buf.subarray(2).toString('utf16le'), encoding: 'utf16le' };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf.subarray(2));
    swapped.swap16();
    return { text: swapped.toString('utf16le'), encoding: 'utf16be' };
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { text: buf.subarray(3).toString('utf8'), encoding: 'utf8-bom' };
  }
  return { text: buf.toString('utf8'), encoding: 'utf8' };
}

function encodeText(text, encoding) {
  switch (encoding) {
    case 'utf16le':
      return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    case 'utf16be': {
      const body = Buffer.from(text, 'utf16le');
      const out = Buffer.alloc(body.length + 2);
      out[0] = 0xfe;
      out[1] = 0xff;
      body.copy(out, 2);
      for (let i = 2; i + 1 < out.length; i += 2) {
        const a = out[i];
        out[i] = out[i + 1];
        out[i + 1] = a;
      }
      return out;
    }
    case 'utf8-bom':
      return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')]);
    default:
      return Buffer.from(text, 'utf8');
  }
}

async function writeTextAtomic(p, text, encoding = 'utf8') {
  const dir = path.dirname(p);
  await fsp.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(p)}.tmp-${process.pid}-${++tmpCounter}`);
  const data = encodeText(text, encoding);
  // Write, flush to disk, then rename. Without the flush a power cut right
  // after the rename can leave a zero length file where the previous settings
  // (or the crash-recovery journal) used to be.
  const handle = await fsp.open(tmp, 'w');
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await fsp.rename(tmp, p);
  } catch (err) {
    // Fall back to an in-place write (for example when the target is held open).
    try {
      await fsp.writeFile(p, data);
    } finally {
      await fsp.unlink(tmp).catch(() => {});
    }
  }
}

/** Reads and parses a JSON file. Returns null when the file is missing or empty. */
async function readJson(p) {
  let text;
  try {
    ({ text } = await readTextAuto(p));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  const trimmed = text.replace(/^\uFEFF/, '').trim();
  if (!trimmed) return null;
  return JSON.parse(trimmed);
}

async function writeJsonAtomic(p, value) {
  await writeTextAtomic(p, JSON.stringify(value, null, 2) + '\n', 'utf8');
}

async function ensureDir(p) {
  await fsp.mkdir(p, { recursive: true });
  return p;
}

async function listDir(p) {
  try {
    return await fsp.readdir(p, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function listDirs(p) {
  const entries = await listDir(p);
  return entries.filter((e) => e.isDirectory()).map((e) => e.name);
}

/**
 * Depth-limited search for files with the given name. Returns absolute paths.
 * The search never follows symbolic links and stops after maxResults matches.
 */
async function findFiles(root, name, { maxDepth = 4, maxResults = 20, skip = [] } = {}) {
  const results = [];
  const skipSet = new Set(skip.map((s) => s.toLowerCase()));
  const target = name.toLowerCase();

  async function walk(dir, depth) {
    if (results.length >= maxResults || depth > maxDepth) return;
    const entries = await listDir(dir);
    for (const entry of entries) {
      if (results.length >= maxResults) return;
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skipSet.has(entry.name.toLowerCase())) continue;
        await walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase() === target) {
        results.push(full);
      }
    }
  }

  if (await isDir(root)) await walk(root, 0);
  return results;
}

async function statSafe(p) {
  try {
    return await fsp.stat(p);
  } catch {
    return null;
  }
}

function sha256File(p) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(p);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

module.exports = {
  exists,
  isDir,
  isFile,
  readTextAuto,
  decodeBuffer,
  encodeText,
  writeTextAtomic,
  readJson,
  writeJsonAtomic,
  ensureDir,
  listDir,
  listDirs,
  findFiles,
  statSafe,
  sha256File,
};
