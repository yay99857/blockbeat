#!/usr/bin/env node
// Builds the BlockBeat static site into _site/ from maps/*.bbmap.
//
//   _site/index.html                         catalog
//   _site/api/v1/maps.json                   index read by the mod (/blockbeat browse)
//   _site/api/v1/maps/<id>.json              details of one map
//   _site/api/v1/maps/<id>/download          the .bbmap (the mod downloads from here)
//   _site/api/v1/maps/<id>/audio.<ext>       in-browser preview
//   _site/demo/                              playable in-browser demo
//
// A package is only included if: file name = "<id>.bbmap", map.json is valid (format 1) and the audio sha256 matches.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { unzipSync, strFromU8 } from 'fflate';

const ROOT = path.dirname(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')));
const OUT = path.join(ROOT, '_site');
const SITE_URL = process.env.SITE_URL || 'https://yay99857.github.io/blockbeat';
const REPO_URL = process.env.REPO_URL || 'https://github.com/yay99857/blockbeat';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

function fail(file, msg) {
  throw new Error(`${file}: ${msg}`);
}

function gitDate(file) {
  try {
    const d = execFileSync('git', ['log', '-1', '--format=%cI', '--', file], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (d) return d;
  } catch { /* not inside a git repository */ }
  return fs.statSync(file).mtime.toISOString();
}

function readMap(file) {
  const name = path.basename(file);
  const files = unzipSync(new Uint8Array(fs.readFileSync(file)));
  if (!files['map.json']) fail(name, 'missing map.json');
  let m;
  try { m = JSON.parse(strFromU8(files['map.json'])); } catch (e) { fail(name, 'invalid map.json: ' + e.message); }
  if (m.format !== 1) fail(name, 'format must be 1');
  if (typeof m.id !== 'string' || !/^[a-z0-9-]{4,32}$/.test(m.id)) fail(name, 'id must be [a-z0-9-]{4,32}');
  if (name !== `${m.id}.bbmap`) fail(name, `the file must be named ${m.id}.bbmap`);
  for (const k of ['title', 'artist', 'mapper']) if (typeof m[k] !== 'string' || !m[k].trim()) fail(name, `${k} is required`);
  if (!m.audio || !['audio.ogg', 'audio.mp3'].includes(m.audio.file)) fail(name, 'audio.file must be audio.ogg or audio.mp3');
  const audio = files[m.audio.file];
  if (!audio) fail(name, `${m.audio.file} is not in the package`);
  const ogg = audio[0] === 0x4f && audio[1] === 0x67 && audio[2] === 0x67 && audio[3] === 0x53;
  const mp3 = (audio[0] === 0x49 && audio[1] === 0x44 && audio[2] === 0x33) || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0);
  if (m.audio.file === 'audio.ogg' ? !ogg : !mp3) {
    fail(name, `${m.audio.file} is not really ${m.audio.file.endsWith('.ogg') ? 'Ogg Vorbis' : 'MP3'} — convert it (osu2bbmap.js does this automatically)`);
  }
  const sha = crypto.createHash('sha256').update(audio).digest('hex');
  if (m.audio.sha256 !== sha) fail(name, `audio.sha256 does not match (it should be ${sha})`);
  if (!isNum(m.audio.duration) || m.audio.duration <= 0) fail(name, 'invalid audio.duration');
  if (!Array.isArray(m.difficulties) || !m.difficulties.length) fail(name, 'no difficulties');
  for (const d of m.difficulties) {
    if (!Array.isArray(d.notes) || !d.notes.length) fail(name, `difficulty ${d.id} has no notes`);
    let prev = -1;
    for (const n of d.notes) {
      if (!isNum(n.t) || n.t < prev) fail(name, `difficulty ${d.id}: notes out of order`);
      if (!isNum(n.yaw) || !isNum(n.pitch) || Math.abs(n.yaw) > 90 || Math.abs(n.pitch) > 60) fail(name, `difficulty ${d.id}: yaw/pitch out of range`);
      prev = n.t;
    }
  }
  const cover = files['cover.png'] ? ['cover.png', files['cover.png']] : files['cover.jpg'] ? ['cover.jpg', files['cover.jpg']] : null;
  return { m, audio, cover, bytes: fs.readFileSync(file), date: gitDate(file) };
}

function summary({ m, cover, date }) {
  return {
    id: m.id, title: m.title, artist: m.artist, mapper: m.mapper,
    duration: m.audio.duration, bpm: isNum(m.bpm) ? m.bpm : undefined, tags: Array.isArray(m.tags) ? m.tags : [],
    difficulties: m.difficulties.map((d) => ({ id: d.id, name: d.name, notes: d.notes.length, sliders: d.notes.filter((n) => n.slider).length })),
    hasCover: !!cover, status: 'ok', createdAt: date,
  };
}

function page(items) {
  const cards = items.map((it) => {
    const diffs = it.difficulties.map((d, i) => `<li class="d d${i % 4}"><b>${esc(d.name)}</b> <span>${d.notes} notes${d.sliders ? ` · ${d.sliders} sliders` : ''}</span></li>`).join('');
    const hay = [it.title, it.artist, it.mapper, ...it.tags].join(' ').toLowerCase();
    return `<article class="card" data-q="${esc(hay)}">
  ${it.hasCover ? `<img class="cover" src="api/v1/maps/${it.id}/cover" alt="" loading="lazy">` : '<div class="cover ph" aria-hidden="true"></div>'}
  <div class="body">
    <h2>${esc(it.title)}</h2>
    <p class="by">${esc(it.artist)} <span class="muted">· mapped by ${esc(it.mapper)} · ${fmtTime(it.duration)}</span></p>
    <ul class="diffs">${diffs}</ul>
    <audio controls preload="none" src="api/v1/maps/${it.id}/audio.${it.audioExt}"></audio>
    <div class="row">
      <a class="btn" href="api/v1/maps/${it.id}/download" download="${it.id}.bbmap">Download .bbmap</a>
      <code title="In Minecraft: /blockbeat browse, or put the file in .minecraft/blockbeat/maps">${esc(it.id)}</code>
    </div>
  </div>
</article>`;
  }).join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>BlockBeat</title>
<meta name="description" content="Maps for BlockBeat, a rhythm + aim mod for Minecraft.">
<link rel="icon" href="favicon.svg">
<link rel="stylesheet" href="site.css">
</head>
<body>
<header class="top"><div class="wrap">
  <a class="brand" href="./"><img src="favicon.svg" alt="" width="28" height="28"> Block<b>Beat</b></a>
  <nav><a href="demo/">Play in the browser</a><a href="${REPO_URL}#submitting-a-map">Submit a map</a><a href="${REPO_URL}">GitHub</a></nav>
</div></header>
<main class="wrap">
  <section class="hero">
    <h1>First-person rhythm + aim, in Minecraft.</h1>
    <p>Blocks appear to the beat of the song; a square shrinks onto each one and you hit it with your crosshair. Sliders, 1v1 duels with spectators.</p>
    <p class="muted small">In-game: <code>/blockbeat browse</code> opens this catalog and downloads maps. To duel: <code>/bbduel challenge &lt;player&gt; &lt;map&gt;</code>.</p>
    <img class="trailer" src="gallery/duel.gif" width="800" height="325" alt="A duel seen by a spectator: two players hit blocks and follow sliders to the beat while the score bar moves">
  </section>
  <label class="search"><span class="sr">Search</span><input id="q" type="search" placeholder="Search by song, artist, mapper or tag" autocomplete="off"></label>
  <p id="count" class="muted small">${items.length} ${items.length === 1 ? 'map' : 'maps'}</p>
  <section id="list" class="grid">
${cards}
  </section>
  <p id="empty" class="muted" hidden>No maps found.</p>
</main>
<footer class="wrap foot muted small">
  <p>BlockBeat is made by yay1147 · code under the MIT license · maps belong to their creators and songs to their rights holders.
  To request removal of a map, <a href="${REPO_URL}/issues/new?title=Map%20removal">open an issue</a>.</p>
</footer>
<script>
const q = document.getElementById('q'), cards = [...document.querySelectorAll('.card')];
const fold = (s) => s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();
q.addEventListener('input', () => {
  const words = fold(q.value).split(/\\s+/).filter(Boolean);
  let n = 0;
  for (const c of cards) { const ok = words.every((w) => fold(c.dataset.q).includes(w)); c.hidden = !ok; if (ok) n++; }
  document.getElementById('count').textContent = n + (n === 1 ? ' map' : ' maps');
  document.getElementById('empty').hidden = n > 0;
});
</script>
</body>
</html>
`;
}

function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'api', 'v1', 'maps'), { recursive: true });
  const dir = path.join(ROOT, 'maps');
  const items = [];
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.bbmap')).sort()) {
    const pkg = readMap(path.join(dir, f));
    const it = summary(pkg);
    const base = path.join(OUT, 'api', 'v1', 'maps', it.id);
    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(path.join(base, 'download'), pkg.bytes);
    const ext = pkg.m.audio.file.split('.').pop();
    fs.writeFileSync(path.join(base, 'audio.' + ext), pkg.audio);
    if (pkg.cover) fs.writeFileSync(path.join(base, 'cover'), pkg.cover[1]);
    const detail = { ...it, source: pkg.m.source || '', previewTime: pkg.m.audio.previewTime || 0, audioSha256: pkg.m.audio.sha256 };
    fs.writeFileSync(path.join(OUT, 'api', 'v1', 'maps', it.id + '.json'), JSON.stringify(detail));
    items.push({ ...it, audioExt: ext });
    console.log(`  ${it.id}: ${it.artist} - ${it.title} [${it.difficulties.map((d) => d.name).join(', ')}]`);
  }
  items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const index = items.map(({ audioExt, ...it }) => it);
  fs.writeFileSync(path.join(OUT, 'api', 'v1', 'maps.json'), JSON.stringify({ items: index, total: index.length, page: 1, pageSize: index.length, site: SITE_URL }));
  fs.writeFileSync(path.join(OUT, 'index.html'), page(items));
  fs.cpSync(path.join(ROOT, 'static'), OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, '.nojekyll'), '');
  console.log(`→ _site (${items.length} map${items.length === 1 ? "" : "s"})`);
}

try { main(); } catch (e) { console.error('error: ' + e.message); process.exit(1); }
