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
export {
  CONTEXTUAL_LONG_BREAK_DAYS,
  CONTEXTUAL_REWIND_MIN_DAYS,
  evaluateContextualResume,
  type ContextualResumeAdvice,
} from "./contextual-resume";
export {
  STALE_SERIES_THRESHOLD_DAYS,
  clearSeriesLifecycle,
  getSeriesLifecycle,
  isHiddenByLifecycle,
  isStaleSeries,
  setSeriesLifecycle,
  staleAgeDays,
  subscribeSeriesLifecycle,
  useSeriesLifecycleVersion,
  type SeriesLifecycleEntry,
  type SeriesLifecycleStatus,
} from "./series-lifecycle";
export {
  buildAiRecapPrompt,
  buildSpoilerFreeRecap,
  generateAiSpoilerFreeRecap,
  type RecapCharacter,
  type RecapEpisodeInput,
  type RecapEpisodeSummary,
  type SpoilerFreeRecap,
} from "./narrative-recap";
export {
  alignSceneByDialogue,
  captureDialogueAnchor,
  clearDialogueAnchors,
  normalizeDialogueText,
  readDialogueAnchor,
  rememberDialogueAnchor,
  sceneAnchorKey,
  type ChapterLike,
  type DialogueAnchor,
  type SceneAlignmentResult,
  type SubtitleCueLike,
} from "./scene-align";
export {
  clearSceneMemory,
  extractSceneQueryTerms,
  indexWatchedCues,
  listSceneMemoryEntries,
  searchWatchedScenes,
  type SceneMemoryCue,
  type SceneMemoryEntry,
  type SceneMemoryHit,
} from "./scene-memory";
