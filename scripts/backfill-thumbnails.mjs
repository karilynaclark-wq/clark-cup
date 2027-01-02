// Make small copies of the photos that are already in the bucket.
//
// Everything uploaded before thumbnails existed is a full-resolution
// original, and the lists were being handed those. This walks the
// bucket, writes a 400px thumbnail beside each image, and fills in the
// thumb_url that photo_entries and memory_photos now carry.
//
// It also rewrites the cache header on the originals. They went up with
// Supabase's default hour, which is why the same photos were fetched
// again every afternoon; the copies this writes get a year.
//
// NOTHING IS DELETED. The original file stays exactly where it is and
// keeps being what the full-screen viewer opens. This only adds.
//
// Safe to run more than once: a thumbnail that already exists is
// skipped unless --force is passed.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfill-thumbnails.mjs [--dry] [--force]

import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFile, readFile, rm, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const run = promisify(execFile);

// sharp is built without a HEIF decoder, and a third of the family's
// photos are HEIC straight off an iPhone. macOS decodes those itself,
// so hand them to sips first and let sharp do the resizing.
async function toJpegBuffer(buf, path) {
  try {
    return await sharp(buf).rotate().toBuffer();
  } catch (err) {
    if (!/heic|heif|bad seek|unsupported/i.test(err.message)) throw err;
    const dir = await mkdtemp(join(tmpdir(), 'heic-'));
    try {
      const src = join(dir, 'in.heic');
      const out = join(dir, 'out.jpg');
      await writeFile(src, buf);
      await run('sips', ['-s', 'format', 'jpeg', src, '--out', out]);
      return await readFile(out);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}

const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !KEY) {
  console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const DRY = process.argv.includes('--dry');
const FORCE = process.argv.includes('--force');

const THUMB_EDGE = 400;
const CACHE_FOREVER = '31536000';
const BUCKET = 'photos';
// Folders holding pictures people actually look at in a list.
const FOLDERS = ['contest', 'events', 'memories'];
// Nothing here appears in a list, so these need no thumbnail -- but they
// were uploaded with the same one-hour cache header, so an avatar was
// being fetched again every hour on every phone.
const CACHE_ONLY = ['avatars', 'submissions', 'family'];

const db = createClient(URL, KEY, { auth: { persistSession: false } });

const isImage = (name) => /\.(jpe?g|png|heic|heif|webp)$/i.test(name);
const thumbPathFor = (path) => {
  const cut = path.lastIndexOf('/');
  return `${path.slice(0, cut)}/thumbs/${path.slice(cut + 1)}`;
};
const publicUrl = (path) => db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;

// Event and memory photos are kept a level deeper -- events/<id>/<file>
// -- so this has to walk down rather than list one level and stop.
// A folder entry comes back with no id, which is how the two are told
// apart; `thumbs` is skipped so reruns do not thumbnail thumbnails.
async function listFolder(folder) {
  const out = [];
  for (let page = 0; ; page++) {
    const { data, error } = await db.storage
      .from(BUCKET)
      .list(folder, { limit: 100, offset: page * 100 });
    if (error) throw error;
    if (!data || data.length === 0) break;
    for (const f of data) {
      if (f.id) out.push({ path: `${folder}/${f.name}`, size: f.metadata?.size ?? 0 });
      else if (f.name !== 'thumbs') out.push(...await listFolder(`${folder}/${f.name}`));
    }
    if (data.length < 100) break;
  }
  return out;
}

// Rewrite a file's cache header, leaving its bytes exactly as they are.
async function recache(path) {
  try {
    const { data: blob, error } = await db.storage.from(BUCKET).download(path);
    if (error) throw error;
    await db.storage.from(BUCKET).update(path, Buffer.from(await blob.arrayBuffer()), {
      contentType: blob.type || 'application/octet-stream',
      cacheControl: CACHE_FOREVER,
    });
    recached++;
  } catch (err) {
    console.error(`cache header FAILED ${path}: ${err.message}`);
  }
}

let made = 0, skipped = 0, failed = 0, savedBytes = 0, recached = 0;

for (const folder of FOLDERS) {
  const files = await listFolder(folder);
  for (const { path, size } of files) {
    // A video cannot be resized here, but it can at least stop being
    // re-fetched every hour.
    if (!isImage(path)) {
      if (!DRY) await recache(path);
      skipped++;
      continue;
    }

    const thumbPath = thumbPathFor(path);
    if (!FORCE) {
      // The file's own directory, not the top-level folder: event and
      // memory photos live a level down, and looking in the wrong place
      // made every rerun redo work it had already done.
      const { data: exists } = await db.storage
        .from(BUCKET)
        .list(thumbPath.slice(0, thumbPath.lastIndexOf('/')),
              { search: path.slice(path.lastIndexOf('/') + 1) });
      if (exists?.some((f) => f.id)) { skipped++; continue; }
    }

    if (DRY) { console.log(`would thumbnail ${path} (${(size / 1024).toFixed(0)} KB)`); made++; continue; }

    try {
      const { data: blob, error } = await db.storage.from(BUCKET).download(path);
      if (error) throw error;
      const original = Buffer.from(await blob.arrayBuffer());

      const decoded = await toJpegBuffer(original, path);
      const thumb = await sharp(decoded)
        .rotate()                                   // honour the EXIF orientation
        .resize(THUMB_EDGE, THUMB_EDGE, { fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 62 })
        .toBuffer();

      const { error: upErr } = await db.storage.from(BUCKET).upload(thumbPath, thumb, {
        contentType: 'image/jpeg', upsert: true, cacheControl: CACHE_FOREVER,
      });
      if (upErr) throw upErr;

      // Give the original a proper cache header too. Same bytes, same
      // path: only the header changes.
      await db.storage.from(BUCKET).update(path, original, {
        contentType: blob.type || 'image/jpeg', cacheControl: CACHE_FOREVER,
      });

      const url = publicUrl(path);
      const thumbUrl = publicUrl(thumbPath);
      // The stored URL may carry a ?v= marker, so match on the path.
      const table = folder === 'contest' ? 'photo_entries' : 'memory_photos';
      const column = folder === 'contest' ? 'photo_url' : 'url';
      await db.from(table).update({ thumb_url: thumbUrl }).like(column, `${url}%`);

      savedBytes += size - thumb.length;
      made++;
      console.log(`${path}  ${(size / 1024).toFixed(0)} KB -> ${(thumb.length / 1024).toFixed(0)} KB`);
    } catch (err) {
      failed++;
      console.error(`FAILED ${path}: ${err.message}`);
    }
  }
}

for (const folder of CACHE_ONLY) {
  for (const { path } of await listFolder(folder)) {
    if (DRY) { console.log(`would re-cache ${path}`); continue; }
    await recache(path);
  }
}

console.log(`\nthumbnails made: ${made}   skipped: ${skipped}   failed: ${failed}`);
console.log(`cache headers rewritten: ${recached}`);
console.log(`a list that used to cost the originals now costs ${(savedBytes / 1024 / 1024).toFixed(1)} MB less`);
