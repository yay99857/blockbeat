# BlockBeat — specification v1

This document is the contract between the **mod** (`blockbeat-mod/`), the **site/API** (`blockbeat-web/`)
and the **editor** (inside the site). Incompatible changes require `format: 2` / `/api/v2`.

---

## 1. Beatmap format: `.bbmap`

A `.bbmap` is a **zip** containing:

| File | Required | Contents |
|---|---|---|
| `map.json` | yes | metadata + difficulties + notes (below) |
| `audio.ogg` *or* `audio.mp3` | no* | the song. Ogg Vorbis is preferred (Minecraft decodes it natively) |
| `cover.png` / `cover.jpg` | no | cover, ≤ 1 MB, ideally 512×512 |

\* If the package has no audio (map removed after a copyright request, or "bring your own audio"),
the player supplies their own file and the game checks it against `audio.sha256` / `audio.duration`.

### `map.json`

```json
{
  "format": 1,
  "id": "a1b2c3d4",
  "title": "Run Away With Me",
  "artist": "Artist",
  "mapper": "mapper-nick",
  "source": "",
  "tags": ["pop", "anime"],
  "audio": {
    "file": "audio.ogg",
    "sha256": "hex of the audio file inside the package",
    "duration": 166.394,
    "previewTime": 42.0
  },
  "bpm": 128.0,
  "offsetMs": 0,
  "difficulties": [
    {
      "id": "normal",
      "name": "Normal",
      "approach": 1.0,
      "notes": [
        { "t": 2.413, "yaw": -12.5, "pitch": -4.0, "nc": true },
        { "t": 2.880, "yaw": 3.1,   "pitch": -9.2 }
      ]
    }
  ]
}
```

| Field | Type | Rule |
|---|---|---|
| `format` | int | always `1` |
| `id` | string | assigned by the **site** on upload (8–16 chars `[a-z0-9]`). Local maps may use `"local-<hash>"` |
| `title`, `artist`, `mapper` | string | 1–120 chars |
| `source`, `tags` | string, string[] | optional |
| `audio.file` | string | name of the audio file in the zip (`audio.ogg` or `audio.mp3`) |
| `audio.sha256` | string | SHA-256 hex (lowercase) **of the audio file's bytes** |
| `audio.duration` | number | seconds |
| `audio.previewTime` | number | seconds; where the site's preview starts |
| `bpm` | number | optional, informational |
| `offsetMs` | int | global map offset (positive = later notes) |
| `difficulties[].id` | string | `[a-z0-9-]{1,32}`, unique within the map |
| `difficulties[].name` | string | display name |
| `difficulties[].approach` | number | seconds the square takes to close (0.5–2.0) |
| `notes[].t` | number | time in seconds, **sorted ascending** |
| `notes[].yaw` | number | degrees relative to the direction the player was facing at the start. **Positive = right.** −90..90 |
| `notes[].pitch` | number | degrees in Minecraft convention: **negative = up**. −60..60 |
| `notes[].nc` | bool | optional: starts a new combo (changes the color, number resets to 1) |
| `notes[].slider` | object | optional: the note is a **slider** (below) |

### Sliders

A slider starts like a normal note (the "head", at `t`/`yaw`/`pitch`); after hitting it, the player holds
the button (mouse or Z/X) and follows with the crosshair the ball that travels along the path.

```json
{ "t": 10.897, "yaw": -12.3, "pitch": -8.1, "nc": true,
  "slider": { "path": [[-12.3, -8.1], [-6.0, -10.2], [1.4, -9.0]], "slides": 2, "duration": 1.344, "ticks": [0.5] } }
```

| Field | Type | Rule |
|---|---|---|
| `path` | `[yaw, pitch][]` | 2–256 points, same units/limits as notes; the 1st point is the head. Already-sampled polyline (osu! curves are converted beforehand) |
| `slides` | int | passes along the path, 1–64 (2 = there and back) |
| `duration` | number | seconds from the head to the end of the last pass (0.02–120) |
| `ticks` | number[] | optional: positions 0..1 along the path checked on **every** pass (up to 64) |

The ball moves at constant speed along the angular length of the path. Slider parts: the head
(50 window), every tick of every pass, every repeat and the end (checked 36 ms before the end, as in osu!stable).
A part counts if, at that instant, the player is holding the button **and** aiming at the ball: within 1.25× the hit
radius to start following and 2.4× while following.

A slider is worth **one** judgement, given at the end: all parts = 300, at least half = 100, any = 50, none = miss.
Combo and score follow the table below like any note (ticks do not add combo).

The combo color and number are **derived** (not stored): each `nc` advances the color
(4 colors in a cycle: pink, blue, yellow, orange) and resets the number. The first note is always `nc`.

Notes are placed **14 blocks** from the player's eye, in the direction `(base yaw + yaw, pitch)`.

### Judgement (the same everywhere)

| Result | Window | Base points |
|---|---|---|
| 300 | ±60 ms | 300 |
| 100 | ±120 ms | 100 |
| 50 | ±170 ms | 50 |
| miss | outside that | 0, resets the combo |

Score per hit: `round(base * (1 + min(combo, 200) / 25))` (combo already incremented).
Accuracy: `(300·n300 + 100·n100 + 50·n50) / (300·total)`.
Rank: SS = 100%; S > 95% with no misses; A > 90%; B > 80%; C > 70%; D.

osu! conversion: the 512×384 playfield becomes yaw = (x − 256) × 0.168° and pitch = −11.46° + (y − 192) × 0.168°;
`approach` = AR preempt. Spinners are dropped. Tool: `scripts/osu2bbmap.js` in the site repository.

---

## 2. HTTP API v1 (`/api/v1`)

### Official site (static)

The official site is static (GitHub Pages, `https://yay99857.github.io/blockbeat`, the mod's default). It only serves files:

| Route | Contents |
|---|---|
| `/api/v1/maps.json` | `{ items: MapSummary[], total, page: 1, pageSize: total }` — the whole index; the mod fetches it and paginates locally |
| `/api/v1/maps/:id.json` | `MapDetail` |
| `/api/v1/maps/:id/download` | the `.bbmap` |
| `/api/v1/maps/:id/audio.<ext>` | the audio, for the in-browser preview |

`MapSummary.difficulties[]` gains `sliders` (number of sliders). Maps are added by pull request to the site repository;
removal by issue. Login, upload through the site, audio conversion, scores and takedown via the panel **do not exist** on the
static site — they remain described below for anyone running their own `blockbeat-web` server.

### Self-hosted server (`blockbeat-web`, optional)

Default base in dev: `http://localhost:8787`. JSON in UTF-8. Errors: `{ "error": "message" }` with an appropriate HTTP status.

### Public (no login)

| Method | Route | Response |
|---|---|---|
| GET | `/api/v1/maps?q=&sort=new\|popular\|title&page=1&pageSize=24` | `{ items: MapSummary[], total, page, pageSize }` |
| GET | `/api/v1/maps/:id` | `MapDetail` |
| GET | `/api/v1/maps/:id/download` | the `.bbmap` (`application/zip`). Removed map → **451** `{error}` |
| GET | `/api/v1/maps/:id/download?noaudio=1` | the `.bbmap` **without audio** (always available, even if removed) |
| GET | `/api/v1/maps/:id/cover` | image or 404 |
| GET | `/api/v1/maps/:id/preview` | audio excerpt (up to 30 s from `previewTime`) or 451/404 |
| GET | `/api/v1/maps/:id/scores?diff=normal&limit=50` | `{ items: Score[] }` best scores per player |

```ts
type MapSummary = {
  id: string; title: string; artist: string; mapper: string;
  duration: number; bpm?: number; tags: string[];
  difficulties: { id: string; name: string; notes: number }[];
  hasCover: boolean; status: "ok" | "removed";
  downloads: number; createdAt: string; // ISO
};
type MapDetail = MapSummary & { source: string; previewTime: number; audioSha256: string; uploader: string };
type Score = { player: string; score: number; accuracy: number; maxCombo: number;
  counts: { "300": number; "100": number; "50": number; miss: number };
  rank: string; mode: "solo" | "duel"; server: string; createdAt: string };
```

### Accounts (site)

| Method | Route | Body / Response |
|---|---|---|
| POST | `/api/v1/auth/register` | `{username, password}` → `{user}` + session cookie |
| POST | `/api/v1/auth/login` | `{username, password}` → `{user}` + cookie |
| POST | `/api/v1/auth/logout` | — |
| GET | `/api/v1/auth/me` | `{user}` or 401 |

`user = { id, username, role: "user" | "admin", strikes: number, banned: boolean }`.
The first registered user becomes `admin`.

### Upload (logged in)

| Method | Route | Body |
|---|---|---|
| POST | `/api/v1/maps` | `multipart/form-data` with field `file` = `.bbmap` (≤ 40 MB). The server validates `map.json`, generates the `id`, recomputes `audio.sha256`, rewrites `map.json` inside the zip and responds with `MapDetail` |
| DELETE | `/api/v1/maps/:id` | owner or admin |
| POST | `/api/v1/audio/convert` | `multipart/form-data` with field `file` = any audio/video (M4A/AAC, WAV, FLAC, WebM…; ≤ 40 MB). Responds with an `audio/ogg` body (Ogg Vorbis, `libvorbis -q:a 6`, audio only) and the `X-BB-Duration` header (seconds, 3 decimals; omitted if the server has no ffprobe). Errors `{error}`: 400 if it cannot be decoded, 413 if it is too large, 503 if ffmpeg is not installed |

A user with `banned: true` cannot upload or convert.
`.bbmap` upload stays strict (only `audio.ogg`/`audio.mp3`); conversion is a separate step
that the editor calls before building the package, using the returned OGG as `audio.ogg`.

### Scores (game servers)

| Method | Route | Body |
|---|---|---|
| POST | `/api/v1/scores` | `{ mapId, diff, player, playerUuid, score, accuracy, maxCombo, counts, rank, mode, server }` |

Required headers: `X-BB-Server: <name>`, `X-BB-Timestamp: <unix ms>`,
`X-BB-Signature: hex(HMAC-SHA256(serverSecret, timestamp + "." + rawBody))`.
Timestamp more than 5 min off → 401. The admin registers servers (name + secret) in the panel.

### Copyright removal (notice-and-takedown)

| Method | Route | Who |
|---|---|---|
| POST | `/api/v1/takedowns` | anyone: `{ mapId, claimantName, claimantEmail, work, description, goodFaith: true, accurate: true, signature }` → `{ id, status: "pending" }` |
| GET | `/api/v1/admin/takedowns?status=pending` | admin |
| POST | `/api/v1/admin/takedowns/:id/accept` | admin → the map becomes `status: "removed"` (audio and preview stop being served; the rest of the map remains), +1 *strike* for the uploader; at 3 strikes the uploader is banned from uploading |
| POST | `/api/v1/admin/takedowns/:id/reject` | admin |
| POST | `/api/v1/admin/maps/:id/restore` | admin (e.g. counter-notice) |
| GET/POST | `/api/v1/admin/servers` | admin: lists / registers a game server `{name}` → returns `{name, secret}` only once |

---

## 3. Multiplayer (mod ↔ Minecraft server)

Maps live in `<game folder>/blockbeat/maps/*.bbmap` on both the client and the server.
The server sends the notes (not the audio) to everyone nearby; duelists need to have the
`.bbmap` with audio locally (checked via `audio.sha256`).

Packets (namespace `blockbeat`): `time_sync` (c↔s), `duel_start` (s→c), `hit` (c→s),
`duel_abort` (c→s), `duel_event` (s→c), `duel_end` (s→c), `audio_query` (s→c), `audio_status` (c→s).
Details in the code (`dev.blockbeat.net`).

### Challenge flow

The client only needs the **audio** (the notes come from the server in `duel_start`); it is identified by
the map's `audio.sha256`. `audio_query` has three modes and the client replies with `audio_status`
(`have`, `missing`, `no_audio`, `error` + reason; the server treats a missing reply as `timeout`):

| Mode | What the client does |
|---|---|
| `check` | only checks whether it has a package **with audio** with that sha |
| `preload` | decodes the audio now (so `duel_start` begins without waiting) |
| `fetch` | if it doesn't have it, downloads `GET {apiUrl}/api/v1/maps/{mapId}/download` and installs it only if the audio sha matches |

1. `/bbduel challenge`: the server sends `check` to both. If the challenger doesn't have it, they get **[Download]**
   (`/bbduel fetch <map>`). If the challenged player doesn't have it and the map is on the site, the invite becomes **[Download and accept]**.
   If the map only exists on the server (`id` `local-…`) and someone is missing it, the challenge is refused immediately, with the reason.
2. `/bbduel accept`: `fetch` (if needed) → `preload` on both → only then teleport + countdown.
   Any failure cancels **before** the teleport.
3. At the end, duelists return to where they were (immediately if cancelled; 5 s later if finished).

The `apiUrl` used for `fetch` is the one in the server's `server.json`. Since it comes from the server, the client only accepts
`https` (or `http` on `localhost`), `mapId` `[a-z0-9-]{4,32}`, package ≤ 80 MB, a valid `map.json` and audio with the exact sha.
