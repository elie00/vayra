import { ArrowLeft, FileX } from "lucide-react";
import { useT } from "@/lib/i18n";

export function LocalFileError({
  path,
  errorMessage,
  onBack,
  onRetry,
}: {
  path: string;
  errorMessage: string | null;
  onBack: () => void;
  onRetry: () => void;
}) {
  const t = useT();
  const filename = path.split(/[\\/]/).pop() ?? path;
  const looksLikeOneDrive = /onedrive/i.test(path);
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-[linear-gradient(180deg,rgba(24,43,62,0.92)_0%,rgba(21,38,54,0.93)_24%,rgba(17,31,44,0.94)_54%,rgba(14,24,35,0.96)_78%,rgba(12,20,27,0.97)_100%)] backdrop-blur-md">
      <div className="flex max-w-xl flex-col items-center gap-5 px-8 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-400/15 text-rose-200">
          <FileX size={26} strokeWidth={1.8} />
        </span>
        <div className="flex flex-col gap-2">
          <h2 className="font-display text-[24px] font-semibold text-white">{t("Couldn't open this file")}</h2>
          <p className="text-[13.5px] leading-relaxed text-white/70">
            {filename}
          </p>
        </div>
        {looksLikeOneDrive && (
          <p className="rounded-xl border border-info/30 bg-info/10 px-4 py-3 text-[12.5px] leading-relaxed text-info/85">
            {t("This file is in OneDrive. If \"Files On-Demand\" is on, the file is a cloud placeholder until it's downloaded. Right-click it in Explorer and pick")}{" "}
            <span className="font-semibold">{t("Always keep on this device")}</span>
            {t(", then try again.")}
          </p>
        )}
        {errorMessage && !looksLikeOneDrive && (
          <p className="rounded-xl border border-white/12 bg-white/5 px-4 py-3 font-mono text-[11.5px] leading-relaxed text-white/65">
            {errorMessage}
          </p>
        )}
        <div className="flex items-center gap-2.5 pt-2">
          <button
            onClick={onBack}
            className="flex h-11 items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 text-[13px] font-medium text-white/75 transition-colors hover:border-white/30 hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft size={14} strokeWidth={2} className="dir-icon" />
            {t("Back to library")}
          </button>
          <button
            onClick={onRetry}
            className="flex h-11 items-center rounded-xl bg-white px-5 text-[13px] font-semibold text-[#0c141b] transition-colors hover:bg-white/90"
          >
            {t("Try again")}
          </button>
        </div>
      </div>
    </div>
  );
}
