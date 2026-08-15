# @crewmind/server

Fastify + WebSocket + SQLite server for Crewmind. Serves the REST API and the
`/ws` WebSocket endpoint, and owns the Claude Agent SDK runtime that powers
`@agent` in each room.

## Run

From the repo root:

```
cp .env.example .env   # fill in ANTHROPIC_API_KEY (and ANTHROPIC_BASE_URL if using a relay/gateway)
npm install
npm run dev:server     # == npm run dev -w @crewmind/server
```

The server listens on `http://localhost:8787` (REST) with the WebSocket
endpoint at `ws://localhost:8787/ws`.

Other scripts (run with `-w @crewmind/server` from the repo root, or directly
inside `apps/server`):

- `npm run dev` — `tsx watch src/index.ts`, restarts on file changes.
- `npm run typecheck` — `tsc --noEmit`.
- `npm run build` — alias for `typecheck`; this MVP ships no compiled output,
  `tsx` runs the TypeScript sources directly.

## Environment variables

Read from the repo-root `.env` (see `.env.example`).

| Variable | Default | Purpose |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | — | API key used by the Claude Agent SDK subprocess. |
| `ANTHROPIC_BASE_URL` | official API | Point at a relay/gateway instead of the official Anthropic API. |
| `CREWMIND_MODEL` | SDK default | Model alias or id passed to `query()` for every room task (e.g. `sonnet`, `opus`). |
| `PORT` | `8787` | REST + WebSocket listen port. |
| `CREWMIND_WORKSPACES_DIR` | `../../workspaces` (resolved against the process cwd, i.e. `apps/server`) | Root directory holding one subfolder per room (`<dir>/<roomId>/`), including that room's `uploads/`. |
| `CREWMIND_DB_PATH` | `./crewmind.db` (resolved against the process cwd) | SQLite database file. Created automatically, along with all tables, on first boot. |

## What it does

- **REST** (`src/routes.ts`): `/api/join`, `/api/rooms`, room messages/events,
  file upload (multipart, stored under `<workspace>/uploads/`), and file
  download (path-traversal guarded — the resolved path must stay inside the
  room's workspace directory).
- **WebSocket** (`src/wsHub.ts`): a client authenticates with `{type:'auth',
  token}`, then `join_room` replays the last 200 messages plus every
  `agent_event` recorded for that room, and `send_message` persists +
  broadcasts to everyone connected to the room. Presence is broadcast
  whenever a room's connected-user set changes.
- **Agent runtime** (`src/agent/manager.ts`): a chat message starting with
  `@agent` (case-insensitive) is queued as a prompt for that room. Each room
  has its own serial queue — only one task runs per room at a time, but
  different rooms run concurrently. Every task runs `claude-agent-sdk`'s
  `query()` with `cwd` set to the room's workspace and `resume` set to the
  room's stored session id, so multi-turn context carries across tasks in the
  same room. Tool calls stream out as `tool_use` agent events, the final
  answer becomes both a `task_done` event and a persisted `kind: 'agent'`
  chat message, and any workspace files touched during the task are reported
  as `file_output` events. Tasks are capped at 10 minutes via
  `AbortController`.

## Database

SQLite (`better-sqlite3`), tables created with `IF NOT EXISTS` on boot:
`users`, `rooms` (with a `session_id` column for Agent SDK session
continuity), `messages`, `agent_events` (full JSON snapshot of each
`AgentEvent`, used to replay task cards on `room_history`).

## Protocol

All types and REST/WS shapes come from `packages/shared/src/protocol.ts` —
this package does not redefine or duplicate them.
