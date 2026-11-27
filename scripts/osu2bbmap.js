#!/usr/bin/env node
// Converte beatmaps do osu! (.osz ou .osu + áudio) em um pacote .bbmap (SPEC.md §1), com sliders.
//
//   node scripts/osu2bbmap.js <arquivo.osz | a.osu b.osu … áudio.mp3> [-o saida.bbmap] [--id <id>]
//                             [--title T] [--artist A] [--mapper M] [--tags a,b]
//
// Só dificuldades do modo osu!standard (Mode 0). Spinners são ignorados.
// O campo do osu! (512×384) vira direções a 14 blocos: ±43° na horizontal, um pouco acima do horizonte.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { unzipSync, zipSync, strToU8, strFromU8 } from 'fflate';


const DEG_PER_PX = (0.75 / 256) * (180 / Math.PI); // mesma escala do demo do navegador
const PITCH0 = -11.46; // centro do campo levemente acima do horizonte (pitch negativo = para cima)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r2 = (v) => Math.round(v * 100) / 100;

// ------------------------------------------------------------------ .osu
export function parseOsu(text) {
  text = text.replace(/^﻿/, '');
  const S = {};
  let sec = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('//')) continue;
    const m = line.match(/^\s*\[(.+)\]\s*$/);
    if (m) { sec = m[1]; S[sec] = []; continue; }
    if (sec) S[sec].push(line);
  }
  const kv = (name) => {
    const o = {};
    for (const l of S[name] || []) { const i = l.indexOf(':'); if (i > 0) o[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
    return o;
  };
  const timing = (S.TimingPoints || []).map((l) => {
    const p = l.split(',');
    return { t: +p[0], bl: +p[1], unin: p.length < 7 ? true : p[6].trim() === '1' };
  }).filter((p) => Number.isFinite(p.t) && Number.isFinite(p.bl)).sort((a, b) => a.t - b.t);
  const objects = [];
  for (const l of S.HitObjects || []) {
    const p = l.split(',');
    const x = +p[0], y = +p[1], t = +p[2], type = +p[3];
    if (!Number.isFinite(t)) continue;
    const o = { x, y, t, nc: !!(type & 4), skip: (type >> 4) & 7 };
    if (type & 1) o.kind = 'circle';
    else if (type & 2) {
      o.kind = 'slider';
      const cp = (p[5] || 'L').split('|');
      o.curve = cp[0];
      o.pts = [{ x, y }, ...cp.slice(1).map((s) => { const [a, b] = s.split(':'); return { x: +a, y: +b }; })];
      o.slides = Math.max(1, +p[6] || 1);
      o.length = +p[7] || 0;
    } else if (type & 8) o.kind = 'spinner';
    else continue;
    objects.push(o);
  }
  objects.sort((a, b) => a.t - b.t);
  return { general: kv('General'), meta: kv('Metadata'), diff: kv('Difficulty'), timing, objects };
}

// ------------------------------------------------------------------ curvas (pixels do osu!)
const polyLen = (P) => { let s = 0; for (let i = 1; i < P.length; i++) s += Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y); return s; };
function bezier(P, out) {
  const n = clamp(Math.ceil(polyLen(P) / 3), 2, 400);
  for (let i = 0; i <= n; i++) {
    const t = i / n, q = P.map((p) => ({ x: p.x, y: p.y }));
    for (let k = q.length - 1; k > 0; k--) for (let j = 0; j < k; j++) { q[j].x += (q[j + 1].x - q[j].x) * t; q[j].y += (q[j + 1].y - q[j].y) * t; }
    out.push(q[0]);
  }
}
function arc(a, b, c, out) {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-2) return bezier([a, b, c], out);
  const A = a.x * a.x + a.y * a.y, B = b.x * b.x + b.y * b.y, C = c.x * c.x + c.y * c.y;
  const ux = (A * (b.y - c.y) + B * (c.y - a.y) + C * (a.y - b.y)) / d, uy = (A * (c.x - b.x) + B * (a.x - c.x) + C * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - ux, a.y - uy), TAU = Math.PI * 2, norm = (v) => ((v % TAU) + TAU) % TAU;
  const t0 = Math.atan2(a.y - uy, a.x - ux), t1 = Math.atan2(b.y - uy, b.x - ux), t2 = Math.atan2(c.y - uy, c.x - ux);
  const span = norm(t1 - t0) < norm(t2 - t0) ? norm(t2 - t0) : -norm(t0 - t2);
  const n = clamp(Math.ceil(Math.abs(span) * r / 3), 2, 400);
  for (let i = 0; i <= n; i++) { const th = t0 + span * i / n; out.push({ x: ux + Math.cos(th) * r, y: uy + Math.sin(th) * r }); }
}
function catmull(P, out) {
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2;
    for (let s = 0; s <= 20; s++) {
      const t = s / 20, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
    }
  }
}
/** Curva do slider cortada/estendida até o comprimento declarado: { pts, cum, len }. */
export function buildPath(o) {
  const P = o.pts, raw = [];
  if (P.length < 2) raw.push(P[0], P[0]);
  else if (o.curve === 'L' || P.length === 2) raw.push(...P);
  else if (o.curve === 'P' && P.length === 3) arc(P[0], P[1], P[2], raw);
  else if (o.curve === 'C') catmull(P, raw);
  else {
    let seg = [P[0]];
    for (let i = 1; i < P.length; i++) {
      seg.push(P[i]);
      const red = i < P.length - 1 && P[i].x === P[i + 1].x && P[i].y === P[i + 1].y;
      if (red || i === P.length - 1) { if (seg.length > 1) bezier(seg, raw); seg = [P[i]]; if (red) i++; }
    }
  }
  const pts = [raw[0]], cum = [0];
  let L = 0;
  for (let i = 1; i < raw.length; i++) {
    const a = pts[pts.length - 1], b = raw[i], d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d < 1e-6) continue;
    if (o.length > 0 && L + d >= o.length) { const f = (o.length - L) / d; pts.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }); L = o.length; cum.push(L); break; }
    pts.push(b); L += d; cum.push(L);
  }
  if (o.length > L && pts.length >= 2) {
    const a = pts[pts.length - 2], b = pts[pts.length - 1], d = Math.hypot(b.x - a.x, b.y - a.y) || 1, e = o.length - L;
    pts.push({ x: b.x + (b.x - a.x) / d * e, y: b.y + (b.y - a.y) / d * e }); L = o.length; cum.push(L);
  }
  return { pts, cum, len: L };
}
function pathAt(path, f) {
  const s = f * path.len, c = path.cum;
  let lo = 0, hi = c.length - 1;
  if (hi <= 0) return path.pts[0];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
  const a = path.pts[lo], b = path.pts[hi], k = clamp((s - c[lo]) / ((c[hi] - c[lo]) || 1), 0, 1);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}
function timingAt(timing, t) {
  let bl = (timing.find((p) => p.unin) || { bl: 500 }).bl, sv = 1;
  for (const p of timing) { if (p.t > t + 1) break; if (p.unin) { bl = p.bl; sv = 1; } else sv = clamp(-100 / p.bl, 0.1, 10); }
  return { bl, sv };
}

const toYaw = (x) => clamp((x - 256) * DEG_PER_PX, -90, 90);
const toPitch = (y) => clamp(PITCH0 + (y - 192) * DEG_PER_PX, -60, 60);

/** Uma dificuldade do osu! → { id, name, approach, notes } do .bbmap. */
export function convertDifficulty(osu) {
  const num = (v, def) => (Number.isFinite(parseFloat(v)) ? parseFloat(v) : def);
  const d = osu.diff;
  const CS = num(d.CircleSize, 4), OD = num(d.OverallDifficulty, 5), AR = num(d.ApproachRate, OD);
  const SM = num(d.SliderMultiplier, 1.4), TR = num(d.SliderTickRate, 1), SL = num(osu.general.StackLeniency, 0.7);
  const preempt = (AR < 5 ? 1200 + 600 * (5 - AR) / 5 : 1200 - 750 * (AR - 5) / 5) / 1000;
  const rPx = 54.4 - 4.48 * CS;
  const objs = [];
  let skipped = 0;
  for (const o of osu.objects) {
    if (o.kind === 'spinner') { skipped++; continue; }
    const n = { t: o.t / 1000, x: o.x, y: o.y, nc: o.nc || objs.length === 0, end: o.t / 1000, stack: 0 };
    if (o.kind === 'slider') {
      const p = buildPath(o), { bl, sv } = timingAt(osu.timing, o.t);
      if (p.len > 1) {
        const slideDur = Math.max(0.05, p.len / (SM * 100 * sv) * bl / 1000);
        const pxPerSec = p.len / slideDur, tickDist = SM * 100 * sv / TR;
        const ticks = [];
        if (tickDist > 1) for (let dd = tickDist; dd < p.len - pxPerSec * 0.01 && ticks.length < 32; dd += tickDist) ticks.push(dd / p.len);
        n.path = p;
        n.slider = { slides: o.slides, duration: slideDur * o.slides, ticks };
        n.end = n.t + slideDur * o.slides;
      }
    }
    objs.push(n);
  }
  // empilhamento simples (notas no mesmo lugar não se escondem)
  for (let i = 1; i < objs.length; i++) {
    const a = objs[i - 1], b = objs[i];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 3 && b.t - a.end < preempt * SL) b.stack = a.stack + 1;
  }
  const notes = objs.map((n) => {
    const off = n.stack * rPx * 0.1;
    const x = n.x - off, y = n.y - off;
    const out = { t: Math.round(n.t * 1000) / 1000, yaw: r2(toYaw(x)), pitch: r2(toPitch(y)) };
    if (n.nc) out.nc = true;
    if (n.slider) {
      // amostra o caminho em até 64 pontos (≥ 4 px entre eles)
      const count = clamp(Math.ceil(n.path.len / 4), 2, 64);
      const pathDeg = [];
      for (let i = 0; i < count; i++) {
        const q = pathAt(n.path, i / (count - 1));
        pathDeg.push([r2(toYaw(q.x - off)), r2(toPitch(q.y - off))]);
      }
      pathDeg[0] = [out.yaw, out.pitch];
      out.slider = { path: pathDeg, slides: n.slider.slides, duration: Math.round(n.slider.duration * 1000) / 1000,
        ticks: n.slider.ticks.map((f) => Math.round(f * 10000) / 10000) };
    }
    return out;
  });
  const name = osu.meta.Version || 'osu!';
  const id = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'diff';
  return { diff: { id, name, approach: Math.round(clamp(preempt, 0.3, 3) * 1000) / 1000, notes }, skipped };
}

// ------------------------------------------------------------------ CLI
/** O que o conteúdo realmente é (extensões mentem: downloads em AAC/M4A renomeados para .mp3 são comuns). */
export function audioKind(b) {
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'ogg'; // OggS
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'mp3'; // ID3
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'mp3'; // frame sync
  return 'other';
}

/** Converte para Ogg Vorbis com o ffmpeg (o Minecraft toca OGG sem nada instalado). */
function toOgg(bytes) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP || '/tmp', 'osu2bb-'));
  try {
    const src = path.join(dir, 'in.bin'), dst = path.join(dir, 'out.ogg');
    fs.writeFileSync(src, bytes);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', src, '-vn', '-c:a', 'libvorbis', '-q:a', '6', dst], { stdio: ['ignore', 'ignore', 'inherit'] });
    return new Uint8Array(fs.readFileSync(dst));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function audioDuration(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  return Math.round(parseFloat(out) * 1000) / 1000;
}

function main(argv) {
  const opts = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o') opts.out = argv[++i];
    else if (a.startsWith('--')) opts[a.slice(2)] = argv[++i];
    else opts.files.push(a);
  }
  if (!opts.files.length) {
    console.error('uso: node scripts/osu2bbmap.js <arquivo.osz | a.osu … áudio> [-o saida.bbmap] [--id id] [--title T] [--artist A] [--mapper M] [--tags a,b]');
    process.exit(2);
  }
  // junta tudo num "pacote" { nome: bytes }
  const files = {};
  for (const f of opts.files) {
    const bytes = new Uint8Array(fs.readFileSync(f));
    if (/\.(osz|zip)$/i.test(f)) Object.assign(files, unzipSync(bytes));
    else files[path.basename(f)] = bytes;
  }
  const names = Object.keys(files);
  const lc = (n) => n.toLowerCase().replace(/\\/g, '/');
  const find = (fn) => { if (!fn) return null; const f = lc(fn); return names.find((n) => lc(n) === f) || names.find((n) => lc(n).endsWith('/' + f)); };
  let maps = names.filter((n) => lc(n).endsWith('.osu')).map((n) => parseOsu(strFromU8(files[n])));
  maps = maps.filter((m) => (m.general.Mode ?? '0').trim() === '0');
  if (!maps.length) throw new Error('nenhuma dificuldade osu!standard encontrada');
  maps.sort((a, b) => a.objects.length - b.objects.length);

  const audioName = find(maps[0].general.AudioFilename) || names.find((n) => /\.(mp3|ogg)$/i.test(n));
  if (!audioName) throw new Error(`áudio "${maps[0].general.AudioFilename}" não encontrado`);
  let audio = files[audioName];
  let ext = audioKind(audio);
  if (ext === 'other') {
    console.log(`  ${audioName} não é MP3/OGG de verdade: convertendo para OGG com o ffmpeg…`);
    audio = toOgg(audio);
    ext = 'ogg';
  }
  const tmp = path.join(fs.mkdtempSync(path.join(process.env.TMPDIR || process.env.TEMP || '/tmp', 'osu2bb-')), 'audio.' + ext);
  fs.writeFileSync(tmp, audio);
  const duration = audioDuration(tmp);
  fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  const sha = crypto.createHash('sha256').update(audio).digest('hex');

  const diffs = [];
  const used = new Set();
  for (const m of maps) {
    const { diff, skipped } = convertDifficulty(m);
    while (used.has(diff.id)) diff.id += '-2';
    used.add(diff.id);
    diffs.push(diff);
    const sliders = diff.notes.filter((n) => n.slider).length;
    console.log(`  ${diff.name}: ${diff.notes.length} notas (${sliders} sliders)${skipped ? `, ${skipped} spinner(s) ignorado(s)` : ''}, approach ${diff.approach}s`);
  }
  const m0 = maps[0].meta, g0 = maps[0].general;
  const id = opts.id || 'o' + crypto.createHash('sha256').update(sha + diffs.map((d) => d.id).join()).digest('hex').replace(/[^a-z0-9]/g, '').slice(0, 11);
  const map = {
    format: 1,
    id,
    title: opts.title || m0.Title || 'Sem título',
    artist: opts.artist || m0.Artist || '?',
    mapper: opts.mapper || m0.Creator || '?',
    source: m0.Source || '',
    tags: opts.tags ? opts.tags.split(',').map((s) => s.trim()).filter(Boolean) : (m0.Tags || '').split(/\s+/).filter(Boolean).slice(0, 12),
    audio: { file: 'audio.' + ext, sha256: sha, duration, previewTime: Math.max(0, (+g0.PreviewTime || 0) / 1000) },
    offsetMs: 0,
    difficulties: diffs,
  };
  const errors = []; // a validação completa fica no build do site (scripts/build.mjs)
  if (errors.length) throw new Error('map.json inválido:\n  ' + errors.slice(0, 10).join('\n  '));
  const out = opts.out || `${id}.bbmap`;
  fs.writeFileSync(out, zipSync({ 'map.json': strToU8(JSON.stringify(map)), ['audio.' + ext]: [audio, { level: 0 }] }));
  console.log(`→ ${out} (id ${id}, ${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/').replace(/^\//, '')}` || process.argv[1]?.endsWith('osu2bbmap.js')) {
  try { main(process.argv.slice(2)); } catch (e) { console.error('erro: ' + e.message); process.exit(1); }
}
