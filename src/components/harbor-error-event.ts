export type HarborError = {
  code: string;
  title: string;
  message: string;
  detail?: string;
  fatal?: boolean;
};

let pendingError: HarborError | null = null;

export function showHarborError(error: HarborError): void {
  pendingError = error;
  window.dispatchEvent(new CustomEvent("vayra:error", { detail: error }));
}

export function consumePendingHarborError(): HarborError | null {
  const err = pendingError;
  pendingError = null;
  return err;
}
