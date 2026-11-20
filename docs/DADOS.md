# Dados, API e eventos

## SQLite (`data/trofeus.db`)

```sql
CREATE TABLE game (
  id TEXT PRIMARY KEY,               -- = pack.id
  title TEXT NOT NULL,
  pack_version INTEGER NOT NULL,
  first_played_at TEXT,
  crown_at TEXT                      -- null até completar o álbum
);

CREATE TABLE selo (
  game_id TEXT NOT NULL REFERENCES game(id),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  rarity TEXT NOT NULL CHECK (rarity IN ('comum','rara','lendaria')),
  category TEXT NOT NULL CHECK (category IN ('historia','exploracao','colecao','desafio')),
  glyph TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (game_id, id)
);

CREATE TABLE unlock (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL,
  selo_id TEXT NOT NULL,
  unlocked_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('auto','confirmed','manual')),
  confidence REAL,
  proof_path TEXT,
  reverted_at TEXT,
  clip_path TEXT,                    -- arquivo do Replay Buffer do OBS (Clipe do selo); bancos antigos ganham a coluna ao abrir
  FOREIGN KEY (game_id, selo_id) REFERENCES selo(game_id, id)
);
CREATE UNIQUE INDEX unlock_active ON unlock(game_id, selo_id) WHERE reverted_at IS NULL;

CREATE TABLE candidate (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL,
  selo_id TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  confidence REAL NOT NULL,
  frame_path TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','rejected','expired'))
);

CREATE TABLE session (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  capture_device TEXT
);

CREATE TABLE setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
```

- A tabela `selo` é sincronizada a partir do `pack.json` ao carregar o jogo.
- Um selo removido numa versão nova do pack mantém o histórico, mas sai da contagem.
- A coroa é calculada: `crown_at` é preenchido quando todos os selos ativos têm `unlock` sem `reverted_at`, e limpo se algum for desfeito.

## Pontos e nível

| Raridade | Pontos |
| --- | --- |
| Comum | 15 |
| Rara | 30 |
| Lendária | 90 |
| Coroa | 180 |

O nível 1 pede 60 pontos, e cada nível seguinte pede 10% a mais que o anterior (arredondado).

## API REST (`http://127.0.0.1:4777/api`)

| Método e rota | Uso |
| --- | --- |
| `GET /games` | Lista packs instalados com progresso |
| `GET /games/:id` | Álbum completo: selos, estado, datas, provas |
| `POST /session` | `{ gameId }` define o jogo ativo |
| `POST /unlocks` | `{ gameId, seloId, source, confidence?, proof?, via? }` desbloqueia (`via: "keywords"` = palavras-chave na tela inteira) |
| `POST /unlocks/:id/revert` | Desfaz (até 10 minutos depois) |
| `GET /candidates?status=pending` | Fila do painel |
| `POST /candidates` | Detector cria candidato `{ gameId, seloId, confidence, frame }` |
| `POST /candidates/:id/accept` | Vira unlock com `source = confirmed` |
| `POST /candidates/:id/reject` | Descarta |
| `GET /profile` | Pontos, nível, contagem por raridade, coroas, últimos selos |
| `GET /detector/status` | Estado do detector e da fonte |
| `POST /frames` | Hub manda um quadro da placa (`image/jpeg`, cabeçalho `x-device-label`); só deste PC, só o mais novo fica na memória |
| `GET /frames/latest` | Detector pega o quadro mais novo (204 se não há quadro dos últimos 3 s) |
| `GET /frames/status` | Hub: se a placa está chegando, de qual dispositivo e quantos quadros por segundo |
| `POST /packs/auto-generate` | `{ gameName, activate? }` cria `packs/<id>/pack.json` (Pack automático) e ativa; 201 criado, 200 já existia, 422 não é jogo |
| `POST /packs/unknown` | Detector avisa um título sem pack visto num menu: `generated`, `suggested` ou `ignored` |
| `GET /detector/replay` | Desbloqueios esperando o clipe do Replay Buffer (entregues uma vez) |
| `POST /detector/replay/:unlockId` | `{ ok, path?, reason? }` liga o arquivo do OBS ao desbloqueio |
| `GET /clips/:unlockId` (fora de `/api`) | O clipe, com suporte a Range |

Frames chegam em base64 (JPEG) e são salvos em `data/proofs/` ou `data/candidates/`.

## Eventos WebSocket (`ws://127.0.0.1:4777/ws`)

Todos no formato `{ "type": "...", "data": { ... } }`.

| Tipo | Quando | Quem ouve |
| --- | --- | --- |
| `selo.unlocked` | Selo desbloqueado (auto, confirmado ou manual) | overlay, hub, painel |
| `selo.reverted` | Desbloqueio desfeito | overlay, hub, painel |
| `crown.unlocked` | Álbum completo | overlay, hub |
| `progress.updated` | Contagem do jogo ativo mudou | overlay, hub |
| `candidate.created` | Detector criou candidato | painel, hub |
| `candidate.resolved` | Candidato aceito ou recusado | painel, hub |
| `game.changed` | Jogo ativo mudou | overlay, hub, painel |
| `detector.status` | `running`, `paused`, `invalid_source`, `obs_disconnected`, `no_frames` (hub não está mandando a placa) | hub, painel |
| `pack.created` | Pack automático criado (e ativado) | hub |
| `pack.suggested` | Detector viu um jogo sem pack e não criou sozinho | hub |
| `selo.clip` | Clipe do Replay Buffer ligado a um desbloqueio | hub |

Payload de `selo.unlocked`:

```json
{
  "type": "selo.unlocked",
  "data": {
    "gameId": "botw",
    "selo": { "id": "escalador", "name": "Escalador", "description": "Alcance o pico mais alto do mapa", "rarity": "rara", "glyph": "montanha" },
    "theme": "campo",
    "points": 30,
    "progress": { "got": 17, "total": 24 },
    "source": "auto",
    "review": true
  }
}
```

`review: true` só vem em desbloqueios pelas palavras-chave com "Confirmar depois" ligado: o painel oferece o desfazer rápido.
