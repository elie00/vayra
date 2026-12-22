export { CONTINUITY_THRESHOLDS } from "./thresholds";
export {
  evaluateContinuity,
  isCompletedPlayback,
  isStartedPlayback,
  type ContinuityInput,
  type ContinuityState,
  type ManualOverride,
} from "./state";
export {
  resolveDetailMovieResumeMs,
  resolveDetailSeriesTarget,
  type DetailSeriesTargetInput,
} from "./detail-target";
export {
  clearOutbox,
  enqueueStremioOutbox,
  flushStremioOutbox,
  listOutboxEntries,
  outboxSize,
  type OutboxFlushResult,
  type StremioOutboxItem,
  type SyncOutboxEntry,
} from "./outbox";
