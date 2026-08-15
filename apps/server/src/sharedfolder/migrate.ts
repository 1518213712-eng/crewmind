// One-time upgrade of existing workspaces to the partitioned shared folder.
//
// ===========================================================================
// DECISION: agent output at the workspace root is MARKED as `outputs`, not
// MOVED into `outputs/`.
// ===========================================================================
//
// The agent's cwd is the workspace root and stays that way, so agents write at
// the root. The tempting fix is to relocate those files into `outputs/` when a
// task ends, which would make the on-disk layout match the partition exactly.
// It was rejected, for three reasons in increasing order of severity:
//
//  1. A task thread runs MULTIPLE turns against a live session. Turn 1 writes
//     `report.md`; if the scan moves it, turn 2 ("把第三节改一下") opens a path
//     that no longer exists — and the agent has no way to know why, because it
//     remembers creating the file itself. Threads can also be reopened days
//     later (scheduler.sendToThread resumes terminal tasks), so there is no
//     "safe" moment after which the paths stop mattering.
//
//  2. Paths escape into places we cannot rewrite. CREWMIND.md, chat messages,
//     and the agent's own session history all cite paths as text. Moving the
//     file silently invalidates every one of those references.
//
//  3. Version history is keyed by relPath. `file_versions` has a UNIQUE index
//     on (room_id, rel_path, version), and preview/versionStore.ts — which is
//     owned by another workstream and offers no rename operation — starts a
//     brand-new chain the moment a path changes. Physically migrating legacy
//     root files would therefore ORPHAN the existing version history of every
//     one of them. That history is precisely the rollback net the architecture
//     leans on for "误伤靠不可变版本快照回滚"; trading it for a tidier
//     directory listing is a bad trade.
//
// What we do instead: `outputs/` is created for real, agents are TOLD to write
// there (agent/manager.ts injects the convention into every new task), and
// anything that still lands at the root is classified as `outputs` anyway. The
// layout converges on being physically true, and nothing is ever yanked out
// from under a running agent to get there. The only physical move in the whole
// feature is `POST /files/move`, which a human triggers explicitly and can see
// the result of.
//
// So this "migration" moves no bytes. It creates the new directories and logs
// what the new classification did to each room's existing files, which is what
// makes the change auditable on the boot where it happens.

import fs from 'node:fs'
import path from 'node:path'
import { ensureRoomWorkspace, listWorkspaceFiles, roomWorkspaceDir } from '../files'

/** Marker file at the workspace root. Dot-prefixed, so the walker never lists it. */
const MARKER_FILENAME = '.crewmind-partitions.json'

interface MarkerContents {
  version: number
  migratedAt: number
  /** Files that were at the root (or a non-partition subdirectory) at upgrade time. */
  classifiedAsOutputs: string[]
}

const MARKER_VERSION = 1

export interface MigrationSummary {
  roomsVisited: number
  roomsMigrated: number
  filesClassifiedAsOutputs: number
}

function markerPath(workspacesDir: string, roomId: string): string {
  return path.join(roomWorkspaceDir(workspacesDir, roomId), MARKER_FILENAME)
}

function alreadyMigrated(workspacesDir: string, roomId: string): boolean {
  try {
    const raw = fs.readFileSync(markerPath(workspacesDir, roomId), 'utf8')
    const parsed = JSON.parse(raw) as Partial<MarkerContents>
    return parsed.version === MARKER_VERSION
  } catch {
    return false
  }
}

/**
 * Upgrades one room's workspace. Idempotent: the marker makes the second call
 * a no-op, and even without it nothing destructive would happen.
 */
export function migrateRoomWorkspace(
  workspacesDir: string,
  roomId: string,
): { migrated: boolean; classifiedAsOutputs: string[] } {
  if (alreadyMigrated(workspacesDir, roomId)) return { migrated: false, classifiedAsOutputs: [] }

  ensureRoomWorkspace(workspacesDir, roomId)

  const workspaceDir = roomWorkspaceDir(workspacesDir, roomId)
  // Pre-existing files that are NOT under uploads/ or archive/ and not already
  // under outputs/ — i.e. everything the old layout scattered at the root.
  const classifiedAsOutputs = listWorkspaceFiles(workspaceDir, roomId, { partition: 'outputs' })
    .filter((file) => !file.relPath.startsWith('outputs/'))
    .map((file) => file.relPath)

  const marker: MarkerContents = {
    version: MARKER_VERSION,
    migratedAt: Date.now(),
    classifiedAsOutputs,
  }
  try {
    fs.writeFileSync(markerPath(workspacesDir, roomId), JSON.stringify(marker, null, 2), 'utf8')
  } catch (err) {
    // A workspace we cannot mark just gets re-examined next boot. Harmless,
    // since the pass moves nothing.
    console.error(`[sharedfolder] could not write partition marker for room ${roomId}:`, err)
  }

  return { migrated: true, classifiedAsOutputs }
}

/**
 * Sweeps every room workspace once at boot. Safe to call on every start: rooms
 * already carrying the marker are skipped, and the pass never moves or deletes
 * anything.
 */
export function migrateWorkspacePartitions(workspacesDir: string): MigrationSummary {
  const summary: MigrationSummary = {
    roomsVisited: 0,
    roomsMigrated: 0,
    filesClassifiedAsOutputs: 0,
  }

  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(workspacesDir, { withFileTypes: true })
  } catch {
    // No workspaces directory yet — a fresh install. Nothing to upgrade.
    return summary
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    summary.roomsVisited++
    try {
      const result = migrateRoomWorkspace(workspacesDir, entry.name)
      if (!result.migrated) continue
      summary.roomsMigrated++
      summary.filesClassifiedAsOutputs += result.classifiedAsOutputs.length
      if (result.classifiedAsOutputs.length > 0) {
        console.log(
          `[sharedfolder] room ${entry.name}: ${result.classifiedAsOutputs.length} pre-existing file(s) ` +
            `now classified as the 'outputs' partition (left in place, paths unchanged): ` +
            result.classifiedAsOutputs.slice(0, 10).join(', ') +
            (result.classifiedAsOutputs.length > 10 ? ', …' : ''),
        )
      }
    } catch (err) {
      console.error(`[sharedfolder] failed to upgrade workspace ${entry.name}:`, err)
    }
  }

  if (summary.roomsMigrated > 0) {
    console.log(
      `[sharedfolder] partition upgrade complete: ${summary.roomsMigrated}/${summary.roomsVisited} workspace(s) upgraded, ` +
        `${summary.filesClassifiedAsOutputs} legacy file(s) classified as 'outputs'. ` +
        `No files were moved — see the note at the top of sharedfolder/migrate.ts.`,
    )
  }

  return summary
}
