import { Radio, Users, X } from "lucide-react";
import { useRef, useState } from "react";
import type { Meta } from "@/lib/cinemeta";
import { useT } from "@/lib/i18n";
import type { ScoredStream } from "@/lib/streams/types";
import { useFocusTrap } from "@/lib/use-focus-trap";
import { formatSize, streamSummaryParts } from "./picker-utils";

export function P2pConfirmModal({
  meta,
  stream,
  onConfirm,
  onCancel,
}: {
  meta: Meta;
  stream: ScoredStream;
  onConfirm: (remember: boolean) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [remember, setRemember] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, true);
  const backdrop = meta.background || meta.poster;
  const title = stream.parsedTitle || stream.title || stream.name || t("This source");
  const summary = streamSummaryParts(stream).filter((p) => !/seed/i.test(p));
  return (
    <main className="fixed inset-0 z-[120] overflow-hidden [background:var(--vayra-canvas-bg,linear-gradient(180deg,#182b3e_0%,#152636_24%,#111f2c_54%,#0e1823_78%,#0c141b_100%))]">
      {backdrop && (
        <img
          src={backdrop}
          alt=""
          aria-hidden
          className="absolute inset-0 h-full w-full object-cover opacity-30 blur-[28px] saturate-150"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-[#0c141b]/75 via-[#111f2c]/65 to-[#0c141b]/90" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="p2p-confirm-title"
        className="relative flex h-full flex-col items-center justify-center gap-6 px-8 text-center"
      >
        <h1 id="p2p-confirm-title" className="max-w-2xl font-display text-[40px] font-medium leading-[1.06] text-white">
          {t("Stream this via peer-to-peer?")}
        </h1>
        <p className="max-w-xl text-[14.5px] leading-relaxed text-white/75">
          {t(
            "This source isn't cached on your debrid, so VAYRA would pull it directly from peers. It can take a moment to start and may buffer on low-seed torrents.",
          )}
        </p>
        <div className="flex max-w-xl flex-col items-center gap-2 rounded-2xl border border-white/12 bg-[#0e1a26]/88 px-5 py-3.5 backdrop-blur-md">
          <span className="line-clamp-2 font-mono text-[13px] text-white/90">{title}</span>
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[12px] text-white/60">
            {stream.seeders != null && (
              <span className="flex items-center gap-1.5 text-white/80">
                <Users size={12} strokeWidth={2.2} />
                {t("{count} seeders", { count: stream.seeders })}
              </span>
            )}
            {stream.size != null && <span>{formatSize(stream.size)}</span>}
            {summary.length > 0 && <span>{summary.join(" · ")}</span>}
          </div>
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 text-[13px] text-white/70 transition-colors hover:text-white/90">
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
            className="h-4 w-4 accent-accent"
          />
          {t("Auto-play peer-to-peer sources from now on")}
        </label>
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={() => onConfirm(remember)}
            className="flex h-12 items-center gap-2 rounded-full bg-white px-6 text-[14px] font-semibold text-[#0c141b] transition-transform hover:scale-[1.02] focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97]"
          >
            <Radio size={15} strokeWidth={2.4} />
            {t("Stream via P2P")}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="flex h-12 items-center gap-2 rounded-full border border-white/12 bg-[#0e1a26]/88 px-6 text-[14px] font-medium text-white/85 backdrop-blur-md transition-colors hover:border-white/25 hover:bg-[#182b3e] hover:text-white focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <X size={15} strokeWidth={2.2} />
            {t("Back to sources")}
          </button>
        </div>
      </div>
    </main>
  );
}
