/** Duration drift threshold (in seconds) before warning on solo resume across different copies. */
export const SOLO_DURATION_MISMATCH_SEC = 30;

export type SoloMismatchInfo = {
  kind: "edition" | "duration" | "both";
  savedDurationSec: number | null;
  currentDurationSec: number;
  savedEdition: string | null;
  currentEdition: string | null;
  deltaSec: number;
};

function normalizeEdition(value: string | null | undefined): string {
  if (!value) return "";
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function detectSoloEditionMismatch(params: {
  resumedAtSec: number;
  currentDurationSec: number;
  savedDurationSec?: number | null;
  savedEdition?: string | null;
  currentEdition?: string | null;
  sameSource: boolean;
}): SoloMismatchInfo | null {
  const {
    resumedAtSec,
    currentDurationSec,
    savedDurationSec = null,
    savedEdition = null,
    currentEdition = null,
    sameSource,
  } = params;

  if (sameSource) return null;
  if (!Number.isFinite(resumedAtSec) || resumedAtSec <= 5) return null;
  if (!Number.isFinite(currentDurationSec) || currentDurationSec <= 0) return null;

  const validSavedDuration =
    typeof savedDurationSec === "number" && Number.isFinite(savedDurationSec) && savedDurationSec > 0
      ? savedDurationSec
      : null;
  const deltaSec = validSavedDuration != null ? Math.abs(currentDurationSec - validSavedDuration) : 0;
  const durationMismatch = validSavedDuration != null && deltaSec > SOLO_DURATION_MISMATCH_SEC;

  const normSaved = normalizeEdition(savedEdition);
  const normCurrent = normalizeEdition(currentEdition);
  const explicitEditionConflict = Boolean(normSaved && normCurrent && normSaved !== normCurrent);
  const implicitEditionConflict = Boolean(normSaved !== normCurrent && durationMismatch);
  const editionMismatch = explicitEditionConflict || implicitEditionConflict;

  if (!durationMismatch && !editionMismatch) return null;

  const kind: SoloMismatchInfo["kind"] =
    durationMismatch && editionMismatch ? "both" : editionMismatch ? "edition" : "duration";

  return {
    kind,
    savedDurationSec: validSavedDuration,
    currentDurationSec,
    savedEdition: savedEdition?.trim() || null,
    currentEdition: currentEdition?.trim() || null,
    deltaSec,
  };
}
