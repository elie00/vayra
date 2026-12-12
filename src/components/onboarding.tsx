import { ArrowRight, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { DoneStep } from "@/components/onboarding/done-step";
import { Dots } from "@/components/onboarding/dots";
import { AccountStep } from "@/components/onboarding/account-step";
import { LayoutStep } from "@/components/onboarding/layout-step";
import { SplashStep } from "@/components/onboarding/splash-step";
import { StreamingStep } from "@/components/onboarding/streaming-step";
import { SubtitlesStep } from "@/components/onboarding/subtitles-step";
import { TmdbStep } from "@/components/onboarding/tmdb-step";
import { WelcomeStep } from "@/components/onboarding/welcome-step";
import { useT } from "@/lib/i18n";
import { useOnboarding } from "@/lib/onboarding";

type StepId = "splash" | "welcome" | "account" | "layout" | "tmdb" | "streaming" | "subtitles" | "done";
const STEPS: StepId[] = ["splash", "welcome", "account", "layout", "tmdb", "streaming", "subtitles", "done"];

export function OnboardingModal() {
  const { onboarded, finishOnboarding } = useOnboarding();
  const t = useT();
  const [stepIdx, setStepIdx] = useState(0);
  const [closing, setClosing] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!onboarded) {
      document.body.style.overflow = "hidden";
      const frame = requestAnimationFrame(() => dialogRef.current?.focus({ preventScroll: true }));
      return () => {
        cancelAnimationFrame(frame);
        document.body.style.overflow = "";
      };
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [onboarded]);

  if (onboarded) return null;

  const step = STEPS[stepIdx];
  const isSplash = step === "splash";
  const next = () => setStepIdx((i) => Math.min(i + 1, STEPS.length - 1));
  const back = () => setStepIdx((i) => Math.max(i - 1, 0));
  const finish = () => {
    setClosing(true);
    setTimeout(finishOnboarding, 320);
  };

  return (
    <div
      className={`fixed inset-0 z-[200] flex items-center justify-center overflow-y-auto bg-canvas/85 p-4 backdrop-blur-md ${
        closing ? "opacity-0 transition-opacity duration-300" : "animate-fade-in"
      }`}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("VAYRA setup")}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          finish();
        }}
        className={`relative my-auto flex max-h-[calc(100dvh-2rem)] w-full max-w-[580px] flex-col overflow-hidden rounded-[28px] border border-edge/70 bg-elevated/95 outline-none shadow-[0_40px_80px_-20px_rgba(0,0,0,0.6)] backdrop-blur-2xl ${
          closing ? "scale-[0.97] opacity-0 transition-[transform,opacity] duration-300" : "animate-modal-in"
        }`}
      >
        {!isSplash && (
          <button
            type="button"
            onClick={finish}
            aria-label={t("Skip setup")}
            className="absolute end-5 top-5 z-10 flex h-9 w-9 items-center justify-center rounded-full text-ink-subtle transition-colors hover:bg-raised hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <X size={17} />
          </button>
        )}

        {isSplash ? (
          <SplashStep onAdvance={next} />
        ) : (
          <>
            <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto overscroll-contain px-5 py-8 sm:min-h-[440px] sm:px-12 sm:py-10">
              <div key={step} className="animate-step-in">
                {step === "welcome" && <WelcomeStep />}
                {step === "account" && <AccountStep />}
                {step === "layout" && <LayoutStep />}
                {step === "tmdb" && <TmdbStep />}
                {step === "streaming" && <StreamingStep />}
                {step === "subtitles" && <SubtitlesStep />}
                {step === "done" && <DoneStep />}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-between gap-y-3 border-t border-edge/70 bg-surface/60 px-4 py-4 sm:px-8 sm:py-5">
              <Dots
                count={STEPS.length - 1}
                active={Math.max(stepIdx - 1, 0)}
                onJump={(i) => setStepIdx(i + 1)}
              />
              <div className="flex items-center gap-2.5">
                {(step === "account" || step === "tmdb" || step === "streaming" || step === "subtitles") && (
                  <button
                    type="button"
                    key={`skip-${step}`}
                    onClick={next}
                    className="animate-skip-in h-11 whitespace-nowrap rounded-full px-4 text-[13px] font-medium text-ink-subtle transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    {t("Skip for now")}
                  </button>
                )}
                {stepIdx > 1 && stepIdx < STEPS.length - 1 && (
                  <button
                    type="button"
                    onClick={back}
                    className="h-11 rounded-full px-5 text-[14px] font-medium text-ink-muted transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    {t("Back")}
                  </button>
                )}
                {stepIdx < STEPS.length - 1 ? (
                  <button
                    type="button"
                    onClick={next}
                    className="flex h-11 items-center gap-2 rounded-full bg-accent px-6 text-[14px] font-semibold text-canvas transition-transform hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97]"
                  >
                    {step === "welcome" ? t("Get Started") : t("Continue")}
                    <ArrowRight size={15} strokeWidth={2.4} className="dir-icon" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={finish}
                    className="flex h-11 items-center gap-2 rounded-full bg-accent px-6 text-[14px] font-semibold text-canvas transition-transform hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97]"
                  >
                    {t("Enter VAYRA")}
                    <ArrowRight size={15} strokeWidth={2.4} className="dir-icon" />
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
