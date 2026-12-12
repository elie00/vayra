import { HarborMark } from "@/components/icons/harbor-mark";
import { useT } from "@/lib/i18n";

export function MobileNotice() {
  const t = useT();
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-7 bg-canvas px-8 text-center">
      <div className="flex items-center gap-3 text-ink">
        <HarborMark className="h-9 w-9 text-accent" />
        <span className="font-display text-[36px] font-semibold leading-none tracking-tight">
          VAYRA
        </span>
      </div>
      <div className="flex max-w-md flex-col gap-3.5">
        <h1 className="text-[19px] font-semibold tracking-tight text-ink">
          {t("Built for desktop resolutions")}
        </h1>
        <p className="text-[14.5px] leading-relaxed text-ink-muted">
          {t(
            "This instance of VAYRA is made for desktop. Our standalone iOS and Android apps are coming soon, each with a bespoke, mobile-first experience built for its native platform.",
          )}
        </p>
        <p className="text-[14.5px] leading-relaxed text-ink-muted">
          {t("For now, please open this site on a desktop, or build VAYRA from source.")}
        </p>
      </div>
      <a
        href="https://github.com/elie00/vayra"
        target="_blank"
        rel="noreferrer"
        className="flex h-11 items-center justify-center rounded-full border border-edge/70 bg-elevated/90 px-6 text-[14px] font-semibold text-ink transition-colors hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent/60"
      >
        {t("Build from source")}
      </a>
    </div>
  );
}
