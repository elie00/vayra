import { Channel, invoke } from "@tauri-apps/api/core";

export type DownloadReceipt = { file: string | null; part: string | null; resume: string | null };

export type DownloadProgress = {
  receivedBytes: number;
  totalBytes: number | null;
  ratio: number;
  receipt?: DownloadReceipt;
};

export type DownloadHandle = {
  promise: Promise<void>;
  abort: () => void;
};

type DownloadEvent =
  | { kind: "started"; total: number | null; resumed: number }
  | { kind: "progress"; received: number; total: number | null }
  | { kind: "done"; received: number; receipt: DownloadReceipt }
  | { kind: "receipt"; receipt: DownloadReceipt }
  | { kind: "error"; message: string }
  | { kind: "canceled"; received: number };

/**
 * Delete a download's file, and the half-written `.part` next to it. Goes through
 * the backend: the fs plugin is scoped to the app's own folders, so removing a file
 * from the user's download directory is refused there.
 */
export async function removeDownloadFile(
  destPath: string,
  downloadRoot: string,
  receipt?: DownloadReceipt,
  expectedBytes?: number,
): Promise<boolean> {
  return invoke<boolean>("download_remove_file", {
    dest: destPath,
    downloadRoot,
    receipt,
    ...(expectedBytes !== undefined ? { expectedBytes } : {}),
  });
}

/** Whether something already sits at this path — same scope reason as above. */
export async function downloadFileExists(path: string): Promise<boolean> {
  // An unavailable filesystem is not proof that a destination is unoccupied.
  return await invoke<boolean>("download_file_exists", { path });
}

export function startDownload(
  id: string,
  url: string,
  destPath: string,
  onProgress: (p: DownloadProgress) => void,
  headers?: Record<string, string>,
  maxBytes?: number,
  receipt?: DownloadReceipt,
): DownloadHandle {
  let settle = () => {};
  let fail = (_e: Error) => {};
  const promise = new Promise<void>((res, rej) => {
    settle = res;
    fail = rej;
  });

  let latest = { receivedBytes: 0, totalBytes: null as number | null, ratio: 0 };
  const emit = (received: number, total: number | null, stamp?: DownloadReceipt) => {
    latest = {
      receivedBytes: received,
      totalBytes: total,
      ratio: total ? Math.min(1, received / total) : 0,
    };
    onProgress({ ...latest, receipt: stamp });
  };

  const channel = new Channel<DownloadEvent>();
  channel.onmessage = (ev) => {
    switch (ev.kind) {
      case "started":
        emit(ev.resumed, ev.total);
        break;
      case "progress":
        emit(ev.received, ev.total);
        break;
      case "done":
        emit(ev.received, ev.received, ev.receipt);
        settle();
        break;
      case "receipt":
        onProgress({ ...latest, receipt: ev.receipt });
        break;
      case "canceled": {
        const e = new Error("Download canceled");
        e.name = "AbortError";
        fail(e);
        break;
      }
      case "error":
        fail(new Error(ev.message));
        break;
    }
  };

  invoke("download_start", {
    id,
    url,
    dest: destPath,
    headers: headers && Object.keys(headers).length > 0 ? headers : null,
    options: { maxBytes: maxBytes ?? null, receipt },
    onEvent: channel,
  }).catch((e: unknown) => {
    fail(e instanceof Error ? e : new Error(String(e)));
  });

  return {
    promise,
    abort: () => {
      void invoke("download_cancel", { id }).catch((e) => console.warn("[download] cancel failed", e));
    },
  };
}
