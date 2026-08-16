// Barrel for the per-user room-folder feature. Import from here rather than
// reaching into ./store.

export {
  createFolderStore,
  type CreateFolderResult,
  type FolderStore,
  type PatchFolderResult,
  type RoomFolderPatch,
  type SqliteDb,
} from './store'
