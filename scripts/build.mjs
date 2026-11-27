#!/usr/bin/env node
// Gera o site estático do BlockBeat em _site/ a partir de maps/*.bbmap.
//
//   _site/index.html                         catálogo
//   _site/api/v1/maps.json                   índice lido pelo mod (/blockbeat browse)
//   _site/api/v1/maps/<id>.json              detalhes de um mapa
//   _site/api/v1/maps/<id>/download          o .bbmap (o mod baixa daqui)
//   _site/api/v1/maps/<id>/audio.<ext>       prévia no navegador
//   _site/demo/                              demo jogável no navegador
//
// Um pacote só entra se: nome do arquivo = "<id>.bbmap", map.json válido (formato 1) e sha256 do áudio conferindo.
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
  } catch { /* fora de um repositório git */ }
  return fs.statSync(file).mtime.toISOString();
}

function readMap(file) {
  const name = path.basename(file);
  const files = unzipSync(new Uint8Array(fs.readFileSync(file)));
  if (!files['map.json']) fail(name, 'sem map.json');
  let m;
  try { m = JSON.parse(strFromU8(files['map.json'])); } catch (e) { fail(name, 'map.json inválido: ' + e.message); }
  if (m.format !== 1) fail(name, 'format precisa ser 1');
  if (typeof m.id !== 'string' || !/^[a-z0-9-]{4,32}$/.test(m.id)) fail(name, 'id precisa ser [a-z0-9-]{4,32}');
  if (name !== `${m.id}.bbmap`) fail(name, `o arquivo precisa se chamar ${m.id}.bbmap`);
  for (const k of ['title', 'artist', 'mapper']) if (typeof m[k] !== 'string' || !m[k].trim()) fail(name, `${k} obrigatório`);
  if (!m.audio || !['audio.ogg', 'audio.mp3'].includes(m.audio.file)) fail(name, 'audio.file precisa ser audio.ogg ou audio.mp3');
  const audio = files[m.audio.file];
  if (!audio) fail(name, `${m.audio.file} não está no pacote`);
  const ogg = audio[0] === 0x4f && audio[1] === 0x67 && audio[2] === 0x67 && audio[3] === 0x53;
  const mp3 = (audio[0] === 0x49 && audio[1] === 0x44 && audio[2] === 0x33) || (audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0);
  if (m.audio.file === 'audio.ogg' ? !ogg : !mp3) {
    fail(name, `${m.audio.file} não é ${m.audio.file.endsWith('.ogg') ? 'Ogg Vorbis' : 'MP3'} de verdade — converta (o osu2bbmap.js faz isso sozinho)`);
  }
  const sha = crypto.createHash('sha256').update(audio).digest('hex');
  if (m.audio.sha256 !== sha) fail(name, `audio.sha256 não confere (o certo é ${sha})`);
  if (!isNum(m.audio.duration) || m.audio.duration <= 0) fail(name, 'audio.duration inválido');
  if (!Array.isArray(m.difficulties) || !m.difficulties.length) fail(name, 'sem dificuldades');
  for (const d of m.difficulties) {
    if (!Array.isArray(d.notes) || !d.notes.length) fail(name, `dificuldade ${d.id} sem notas`);
    let prev = -1;
    for (const n of d.notes) {
      if (!isNum(n.t) || n.t < prev) fail(name, `dificuldade ${d.id}: notas fora de ordem`);
      if (!isNum(n.yaw) || !isNum(n.pitch) || Math.abs(n.yaw) > 90 || Math.abs(n.pitch) > 60) fail(name, `dificuldade ${d.id}: yaw/pitch fora do limite`);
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
    const diffs = it.difficulties.map((d, i) => `<li class="d d${i % 4}"><b>${esc(d.name)}</b> <span>${d.notes} notas${d.sliders ? ` · ${d.sliders} sliders` : ''}</span></li>`).join('');
    const hay = [it.title, it.artist, it.mapper, ...it.tags].join(' ').toLowerCase();
    return `<article class="card" data-q="${esc(hay)}">
  ${it.hasCover ? `<img class="cover" src="api/v1/maps/${it.id}/cover" alt="" loading="lazy">` : '<div class="cover ph" aria-hidden="true"></div>'}
  <div class="body">
    <h2>${esc(it.title)}</h2>
    <p class="by">${esc(it.artist)} <span class="muted">· mapa de ${esc(it.mapper)} · ${fmtTime(it.duration)}</span></p>
    <ul class="diffs">${diffs}</ul>
    <audio controls preload="none" src="api/v1/maps/${it.id}/audio.${it.audioExt}"></audio>
    <div class="row">
      <a class="btn" href="api/v1/maps/${it.id}/download" download="${it.id}.bbmap">Baixar .bbmap</a>
      <code title="No Minecraft: /blockbeat browse, ou coloque o arquivo em .minecraft/blockbeat/maps">${esc(it.id)}</code>
    </div>
  </div>
</article>`;
  }).join('\n');
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>BlockBeat</title>
<meta name="description" content="Mapas para o BlockBeat, mod de ritmo + mira para Minecraft.">
<link rel="icon" href="favicon.svg">
<link rel="stylesheet" href="site.css">
</head>
<body>
<header class="top"><div class="wrap">
  <a class="brand" href="./"><img src="favicon.svg" alt="" width="28" height="28"> Block<b>Beat</b></a>
  <nav><a href="demo/">Jogar no navegador</a><a href="${REPO_URL}#enviar-um-mapa">Enviar mapa</a><a href="${REPO_URL}">GitHub</a></nav>
</div></header>
<main class="wrap">
  <section class="hero">
    <h1>Ritmo + mira em primeira pessoa, no Minecraft.</h1>
    <p>Blocos aparecem no ritmo da música; um quadrado encolhe até cada um e você acerta com a mira. Sliders, duelos 1x1 com plateia.</p>
    <p class="muted small">No jogo: <code>/blockbeat browse</code> abre este catálogo e baixa os mapas. Para duelar: <code>/bbduel challenge &lt;jogador&gt; &lt;mapa&gt;</code>.</p>
  </section>
  <label class="search"><span class="sr">Buscar</span><input id="q" type="search" placeholder="Buscar por música, artista, mapper ou tag" autocomplete="off"></label>
  <p id="count" class="muted small">${items.length} ${items.length === 1 ? 'mapa' : 'mapas'}</p>
  <section id="list" class="grid">
${cards}
  </section>
  <p id="empty" class="muted" hidden>Nenhum mapa encontrado.</p>
</main>
<footer class="wrap foot muted small">
  <p>BlockBeat é feito por yay1147 · código sob licença MIT · os mapas pertencem a quem os fez e as músicas, aos seus detentores.
  Para pedir a remoção de um mapa, <a href="${REPO_URL}/issues/new?title=Remo%C3%A7%C3%A3o%20de%20mapa">abra uma issue</a>.</p>
</footer>
<script>
const q = document.getElementById('q'), cards = [...document.querySelectorAll('.card')];
const fold = (s) => s.normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toLowerCase();
q.addEventListener('input', () => {
  const words = fold(q.value).split(/\\s+/).filter(Boolean);
  let n = 0;
  for (const c of cards) { const ok = words.every((w) => fold(c.dataset.q).includes(w)); c.hidden = !ok; if (ok) n++; }
  document.getElementById('count').textContent = n + (n === 1 ? ' mapa' : ' mapas');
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
  console.log(`→ _site (${items.length} mapas)`);
}

try { main(); } catch (e) { console.error('erro: ' + e.message); process.exit(1); }
