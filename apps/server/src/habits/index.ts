// Barrel for the routing-habit feature (the butler's memory of how this room
// usually wants a kind of task handled). Import from here rather than reaching
// into ./store or ./signature.

export {
  coercePlan,
  createHabitStore,
  isHabitFresh,
  type HabitPatch,
  type HabitStore,
  type SqliteDb,
} from './store'
export {
  describeSignature,
  keywordFingerprint,
  taskSignature,
  type SignatureInput,
} from './signature'
