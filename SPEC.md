# BlockBeat — especificação v1

Este documento é o contrato entre o **mod** (`blockbeat-mod/`), o **site/API** (`blockbeat-web/`)
e o **editor** (dentro do site). Mudanças incompatíveis exigem `format: 2` / `/api/v2`.

---

## 1. Formato de beatmap: `.bbmap`

Um `.bbmap` é um **zip** com:

| Arquivo | Obrigatório | Conteúdo |
|---|---|---|
| `map.json` | sim | metadados + dificuldades + notas (abaixo) |
| `audio.ogg` *ou* `audio.mp3` | não* | a música. Ogg Vorbis é o preferido (o Minecraft decodifica nativamente) |
| `cover.png` / `cover.jpg` | não | capa, ≤ 1 MB, idealmente 512×512 |

\* Se o pacote vier sem áudio (mapa removido por pedido de direito autoral, ou "bring your own audio"),
o jogador coloca o arquivo dele e o jogo confere pelo `audio.sha256` / `audio.duration`.

### `map.json`

```json
{
  "format": 1,
  "id": "a1b2c3d4",
  "title": "Run Away With Me",
  "artist": "Artista",
  "mapper": "nick-do-mapper",
  "source": "",
  "tags": ["pop", "anime"],
  "audio": {
    "file": "audio.ogg",
    "sha256": "hex do arquivo de áudio dentro do pacote",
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

| Campo | Tipo | Regra |
|---|---|---|
| `format` | int | sempre `1` |
| `id` | string | definido pelo **site** no upload (8–16 chars `[a-z0-9]`). Mapas locais podem usar `"local-<hash>"` |
| `title`, `artist`, `mapper` | string | 1–120 chars |
| `source`, `tags` | string, string[] | opcionais |
| `audio.file` | string | nome do arquivo de áudio no zip (`audio.ogg` ou `audio.mp3`) |
| `audio.sha256` | string | SHA-256 hex (minúsculo) **dos bytes do arquivo de áudio** |
| `audio.duration` | number | segundos |
| `audio.previewTime` | number | segundos; onde o preview do site começa |
| `bpm` | number | opcional, informativo |
| `offsetMs` | int | deslocamento global do mapa (positivo = notas mais tarde) |
| `difficulties[].id` | string | `[a-z0-9-]{1,32}`, único no mapa |
| `difficulties[].name` | string | nome exibido |
| `difficulties[].approach` | number | segundos que o quadrado leva para fechar (0.5–2.0) |
| `notes[].t` | number | tempo em segundos, **ordenado crescente** |
| `notes[].yaw` | number | graus relativos à direção em que o jogador olhava no início. **Positivo = direita.** −90..90 |
| `notes[].pitch` | number | graus no padrão do Minecraft: **negativo = para cima**. −60..60 |
| `notes[].nc` | bool | opcional: inicia novo combo (troca a cor, número volta a 1) |
| `notes[].slider` | objeto | opcional: a nota é um **slider** (abaixo) |

### Sliders

Um slider começa como uma nota normal (a "cabeça", em `t`/`yaw`/`pitch`); depois de acertá-la, o jogador segura
o botão (mouse ou Z/X) e acompanha com a mira a bola que percorre o caminho.

```json
{ "t": 10.897, "yaw": -12.3, "pitch": -8.1, "nc": true,
  "slider": { "path": [[-12.3, -8.1], [-6.0, -10.2], [1.4, -9.0]], "slides": 2, "duration": 1.344, "ticks": [0.5] } }
```

| Campo | Tipo | Regra |
|---|---|---|
| `path` | `[yaw, pitch][]` | 2–256 pontos, mesmas unidades/limites das notas; o 1º ponto é a cabeça. Polilinha já amostrada (curvas do osu! são convertidas antes) |
| `slides` | int | passadas pelo caminho, 1–64 (2 = vai e volta) |
| `duration` | number | segundos da cabeça até o fim da última passada (0.02–120) |
| `ticks` | number[] | opcional: posições 0..1 ao longo do caminho checadas em **cada** passada (até 64) |

A bola anda com velocidade constante pelo comprimento angular do caminho. Partes do slider: a cabeça
(janela de 50), cada tick de cada passada, cada repetição e o fim (checado 36 ms antes do fim, como no osu!stable).
Uma parte conta se, naquele instante, o jogador está segurando o botão **e** mirando a bola: dentro de 1,25× o raio
de acerto para começar a acompanhar e 2,4× enquanto acompanha.

O slider vale **um** julgamento, dado no fim: todas as partes = 300, ao menos metade = 100, alguma = 50, nenhuma = miss.
Combo e pontuação seguem a tabela abaixo como qualquer nota (os ticks não somam combo).

A cor e o número do combo são **derivados** (não armazenados): cada `nc` avança a cor
(4 cores em ciclo: rosa, azul, amarelo, laranja) e reinicia o número. A primeira nota sempre é `nc`.

Notas são posicionadas a **14 blocos** do olho do jogador, na direção `(yaw base + yaw, pitch)`.

### Julgamento (igual em todo lugar)

| Resultado | Janela | Pontos base |
|---|---|---|
| 300 | ±60 ms | 300 |
| 100 | ±120 ms | 100 |
| 50 | ±170 ms | 50 |
| miss | fora disso | 0, zera o combo |

Score por acerto: `round(base * (1 + min(combo, 200) / 25))` (combo já incrementado).
Precisão: `(300·n300 + 100·n100 + 50·n50) / (300·total)`.
Rank: SS = 100%; S > 95% sem miss; A > 90%; B > 80%; C > 70%; D.

Conversão do osu!: o campo 512×384 vira yaw = (x − 256) × 0,168° e pitch = −11,46° + (y − 192) × 0,168°;
`approach` = preempt do AR. Spinners são descartados. Ferramenta: `scripts/osu2bbmap.js` no repositório do site.

---

## 2. API HTTP v1 (`/api/v1`)

### Site oficial (estático)

O site oficial é estático (GitHub Pages, `https://yay99857.github.io/blockbeat`, padrão do mod). Ele serve só arquivos:

| Rota | Conteúdo |
|---|---|
| `/api/v1/maps.json` | `{ items: MapSummary[], total, page: 1, pageSize: total }` — o índice inteiro; o mod busca e pagina localmente |
| `/api/v1/maps/:id.json` | `MapDetail` |
| `/api/v1/maps/:id/download` | o `.bbmap` |
| `/api/v1/maps/:id/audio.<ext>` | o áudio, para a prévia no navegador |

`MapSummary.difficulties[]` ganha `sliders` (quantos sliders). Mapas entram por pull request no repositório do site;
remoção por issue. Login, upload pelo site, conversão de áudio, scores e takedown pelo painel **não existem** no site
estático — continuam descritos abaixo para quem rodar o servidor `blockbeat-web` próprio.

### Servidor próprio (`blockbeat-web`, opcional)

Base padrão em dev: `http://localhost:8787`. JSON em UTF-8. Erros: `{ "error": "mensagem" }` com status HTTP adequado.

### Público (sem login)

| Método | Rota | Resposta |
|---|---|---|
| GET | `/api/v1/maps?q=&sort=new\|popular\|title&page=1&pageSize=24` | `{ items: MapSummary[], total, page, pageSize }` |
| GET | `/api/v1/maps/:id` | `MapDetail` |
| GET | `/api/v1/maps/:id/download` | o `.bbmap` (`application/zip`). Mapa removido → **451** `{error}` |
| GET | `/api/v1/maps/:id/download?noaudio=1` | o `.bbmap` **sem áudio** (sempre disponível, mesmo se removido) |
| GET | `/api/v1/maps/:id/cover` | imagem ou 404 |
| GET | `/api/v1/maps/:id/preview` | trecho de áudio (até 30 s a partir de `previewTime`) ou 451/404 |
| GET | `/api/v1/maps/:id/scores?diff=normal&limit=50` | `{ items: Score[] }` melhores scores por jogador |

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

### Contas (site)

| Método | Rota | Corpo / Resposta |
|---|---|---|
| POST | `/api/v1/auth/register` | `{username, password}` → `{user}` + cookie de sessão |
| POST | `/api/v1/auth/login` | `{username, password}` → `{user}` + cookie |
| POST | `/api/v1/auth/logout` | — |
| GET | `/api/v1/auth/me` | `{user}` ou 401 |

`user = { id, username, role: "user" | "admin", strikes: number, banned: boolean }`.
O primeiro usuário registrado vira `admin`.

### Upload (logado)

| Método | Rota | Corpo |
|---|---|---|
| POST | `/api/v1/maps` | `multipart/form-data` com campo `file` = `.bbmap` (≤ 40 MB). O servidor valida o `map.json`, gera `id`, recalcula `audio.sha256`, regrava o `map.json` dentro do zip e responde `MapDetail` |
| DELETE | `/api/v1/maps/:id` | dono ou admin |
| POST | `/api/v1/audio/convert` | `multipart/form-data` com campo `file` = qualquer áudio/vídeo (M4A/AAC, WAV, FLAC, WebM…; ≤ 40 MB). Responde o corpo `audio/ogg` (Ogg Vorbis, `libvorbis -q:a 6`, só áudio) e o cabeçalho `X-BB-Duration` (segundos, 3 casas; omitido se o servidor não tiver ffprobe). Erros `{error}`: 400 se não der para decodificar, 413 se for grande demais, 503 se o ffmpeg não estiver instalado |

Usuário com `banned: true` não pode enviar nem converter.
O upload de `.bbmap` continua estrito (só `audio.ogg`/`audio.mp3`); a conversão é um passo separado
que o editor chama antes de montar o pacote, usando o OGG devolvido como `audio.ogg`.

### Scores (servidores de jogo)

| Método | Rota | Corpo |
|---|---|---|
| POST | `/api/v1/scores` | `{ mapId, diff, player, playerUuid, score, accuracy, maxCombo, counts, rank, mode, server }` |

Cabeçalhos obrigatórios: `X-BB-Server: <nome>`, `X-BB-Timestamp: <unix ms>`,
`X-BB-Signature: hex(HMAC-SHA256(serverSecret, timestamp + "." + corpoBruto))`.
Timestamp com mais de 5 min de diferença → 401. Admin cadastra servidores (nome + segredo) no painel.

### Remoção por direito autoral (notice-and-takedown)

| Método | Rota | Quem |
|---|---|---|
| POST | `/api/v1/takedowns` | qualquer pessoa: `{ mapId, claimantName, claimantEmail, work, description, goodFaith: true, accurate: true, signature }` → `{ id, status: "pending" }` |
| GET | `/api/v1/admin/takedowns?status=pending` | admin |
| POST | `/api/v1/admin/takedowns/:id/accept` | admin → o mapa vira `status: "removed"` (áudio e preview deixam de ser servidos; o resto do mapa continua), +1 *strike* no uploader; com 3 strikes o uploader é banido de enviar |
| POST | `/api/v1/admin/takedowns/:id/reject` | admin |
| POST | `/api/v1/admin/maps/:id/restore` | admin (ex.: contra-notificação) |
| GET/POST | `/api/v1/admin/servers` | admin: lista / cadastra servidor de jogo `{name}` → devolve `{name, secret}` uma única vez |

---

## 3. Multiplayer (mod ↔ servidor Minecraft)

Os mapas ficam em `<pasta do jogo>/blockbeat/maps/*.bbmap` tanto no cliente quanto no servidor.
O servidor envia as notas (não o áudio) para todos que estão perto; os duelistas precisam ter o
`.bbmap` com áudio localmente (conferido por `audio.sha256`).

Pacotes (namespace `blockbeat`): `time_sync` (c↔s), `duel_start` (s→c), `hit` (c→s),
`duel_abort` (c→s), `duel_event` (s→c), `duel_end` (s→c), `audio_query` (s→c), `audio_status` (c→s).
Detalhes no código (`dev.blockbeat.net`).

### Fluxo do desafio

O cliente só precisa do **áudio** (as notas vêm do servidor no `duel_start`); ele é identificado pelo
`audio.sha256` do mapa. `audio_query` tem três modos e o cliente responde com `audio_status`
(`have`, `missing`, `no_audio`, `error` + motivo; o servidor trata falta de resposta como `timeout`):

| Modo | O que o cliente faz |
|---|---|
| `check` | só confere se tem um pacote **com áudio** com esse sha |
| `preload` | decodifica o áudio agora (o `duel_start` começa sem espera) |
| `fetch` | se não tiver, baixa `GET {apiUrl}/api/v1/maps/{mapId}/download` e só instala se o sha do áudio bater |

1. `/bbduel challenge`: o servidor manda `check` aos dois. Se o desafiante não tem, recebe **[Baixar]**
   (`/bbduel fetch <mapa>`). Se o desafiado não tem e o mapa está no site, o convite vira **[Baixar e aceitar]**.
   Se o mapa só existe no servidor (`id` `local-…`) e falta para alguém, o desafio é recusado na hora, com o motivo.
2. `/bbduel accept`: `fetch` (se preciso) → `preload` nos dois → só então teleporte + contagem.
   Qualquer falha cancela **antes** do teleporte.
3. No fim, os duelistas voltam para onde estavam (na hora se cancelado; 5 s depois se terminou).

O `apiUrl` usado no `fetch` é o do `server.json` do servidor. Como ele vem do servidor, o cliente só aceita
`https` (ou `http` em `localhost`), `mapId` `[a-z0-9-]{4,32}`, pacote ≤ 80 MB, `map.json` válido e áudio com o sha exato.
