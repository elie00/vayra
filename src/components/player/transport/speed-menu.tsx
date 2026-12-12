import { Clock, Gauge, Plus, Settings2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { SLEEP_PRESETS, type SleepMode, type SleepTimerState } from "@/views/player/hooks/use-sleep-timer";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";
import { useMenuSide } from "../menu-side";
import { Tooltip } from "./tooltip";

const CURATED_SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const CURATED_SLEEP_IDS = ["30", "60", "ep", "ep2"];

function formatRemaining(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function sleepMinuteLabel(m: number, t: ReturnType<typeof useT>): string {
  if (m >= 60 && m % 60 === 0) return t("{n} hr", { n: m / 60 });
  return t("{n} min", { n: m });
}

export function SpeedMenu({
  rate,
  onRate,
  sleep,
  onOpenChange,
}: {
  rate: number;
  onRate: (r: number) => void;
  sleep?: SleepTimerState;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useT();
  const { settings, update } = useSettings();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const { side, measure } = useMenuSide(wrap, 400);
  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);
  useEffect(() => {
    if (!open) setEditing(false);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const speedList = useMemo(() => {
    const entries = new Map<number, boolean>();
    for (const s of CURATED_SPEEDS) entries.set(s, false);
    for (const s of settings.customPlaybackSpeeds) if (!entries.has(s)) entries.set(s, true);
    return [...entries.entries()]
      .map(([value, custom]) => ({ value, custom }))
      .sort((a, b) => a.value - b.value);
  }, [settings.customPlaybackSpeeds]);

  const sleepList = useMemo(() => {
    const minutes = new Map<number, boolean>();
    for (const p of SLEEP_PRESETS) {
      if (p.mode.kind === "minutes" && CURATED_SLEEP_IDS.includes(p.id)) minutes.set(p.mode.total, false);
    }
    for (const m of settings.customSleepMinutes) if (!minutes.has(m)) minutes.set(m, true);
    const minuteRows = [...minutes.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([total, custom]) => ({
        id: `m${total}`,
        label: sleepMinuteLabel(total, t),
        mode: { kind: "minutes", total, firesAt: 0 } as SleepMode,
        custom,
      }));
    const episodeRows = SLEEP_PRESETS.filter(
      (p) => CURATED_SLEEP_IDS.includes(p.id) && p.mode.kind !== "minutes",
    ).map((p) => ({ id: p.id, label: t(p.label), mode: p.mode, custom: false }));
    return [...minuteRows, ...episodeRows];
  }, [settings.customSleepMinutes, t]);

  const current = Math.abs(rate - 1) < 0.01 ? "1×" : `${rate}×`;
  const sleepActive = sleep != null && sleep.mode.kind !== "off";
  const accent = open || Math.abs(rate - 1) > 0.01 || sleepActive;
  const sleepLabel = (() => {
    if (!sleep || sleep.mode.kind === "off") return null;
    if (sleep.mode.kind === "minutes" && sleep.remainingMs != null) return formatRemaining(sleep.remainingMs);
    if (sleep.mode.kind === "end_episode") return t("End ep");
    if (sleep.mode.kind === "end_next_episode") return t("+{n} ep", { n: sleep.mode.remaining });
    return null;
  })();

  const addSpeed = (raw: number) => {
    const v = Math.round(raw * 100) / 100;
    if (!Number.isFinite(v) || v < 0.1 || v > 4) return false;
    if (CURATED_SPEEDS.includes(v) || settings.customPlaybackSpeeds.includes(v)) return false;
    update({ customPlaybackSpeeds: [...settings.customPlaybackSpeeds, v] });
    return true;
  };
  const removeSpeed = (v: number) =>
    update({ customPlaybackSpeeds: settings.customPlaybackSpeeds.filter((x) => x !== v) });
  const addSleep = (raw: number) => {
    const m = Math.round(raw);
    if (!Number.isFinite(m) || m < 1 || m > 1440) return false;
    if (settings.customSleepMinutes.includes(m)) return false;
    update({ customSleepMinutes: [...settings.customSleepMinutes, m] });
    return true;
  };
  const removeSleep = (total: number) =>
    update({ customSleepMinutes: settings.customSleepMinutes.filter((x) => x !== total) });

  return (
    <div ref={wrap} className="relative">
      <Tooltip label={sleep ? t("Speed & sleep") : t("Playback speed")}>
        <button
          onClick={() => {
            if (!open) measure();
            setOpen((o) => !o);
          }}
          aria-label={t("Speed and sleep timer")}
          className={`flex h-10 min-w-10 items-center justify-center gap-1 rounded-full px-2 transition-[background-color,color,transform] duration-150 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 motion-reduce:transition-none ${
            accent ? "bg-accent/18 text-white ring-1 ring-accent/45 hover:bg-accent/26" : "text-white/80 hover:bg-white/12 hover:text-white"
          }`}
        >
          <Gauge size={19} strokeWidth={1.9} />
          {sleepActive && sleepLabel ? (
            <span className="flex items-center gap-0.5 text-[11px] font-bold tabular-nums tracking-wider">
              <Clock size={11} strokeWidth={2.4} />
              {sleepLabel}
            </span>
          ) : Math.abs(rate - 1) > 0.01 ? (
            <span className="text-[11px] font-bold tabular-nums tracking-wider">{current}</span>
          ) : null}
        </button>
      </Tooltip>
      {open && (
        <div
          className={`absolute bottom-[calc(100%+12px)] ${side === "start" ? "start-0" : "end-0"} w-[400px] max-w-[calc(100vw-32px)] overflow-hidden rounded-2xl border border-white/12 bg-[#0e1a26]/94 shadow-[0_28px_72px_-20px_rgba(0,0,0,0.92)] backdrop-blur-xl`}
        >
          <div className={`grid ${sleep ? "grid-cols-2" : "grid-cols-1"}`}>
            <Section title={t("Playback speed")}>
              {speedList.map((s) => (
                <Row
                  key={s.value}
                  selected={Math.abs(s.value - rate) < 0.01}
                  label={s.value === 1 ? t("Normal") : `${s.value}×`}
                  hint={s.value === 1 ? t("default") : undefined}
                  onRemove={editing && s.custom ? () => removeSpeed(s.value) : undefined}
                  onClick={() => {
                    onRate(s.value);
                    setOpen(false);
                  }}
                />
              ))}
              {editing && <AddPresetInput placeholder={t("e.g. 1.35")} suffix="×" onAdd={addSpeed} />}
            </Section>
            {sleep && (
              <Section title={t("Sleep timer")} leftBorder>
                {sleepList.map((p) => {
                  const isSel =
                    (sleep.mode.kind === "minutes" &&
                      p.mode.kind === "minutes" &&
                      sleep.mode.total === p.mode.total) ||
                    (sleep.mode.kind === p.mode.kind && p.mode.kind !== "minutes");
                  const hint =
                    isSel && sleep.remainingMs != null && p.mode.kind === "minutes"
                      ? formatRemaining(sleep.remainingMs)
                      : undefined;
                  const total = p.mode.kind === "minutes" ? p.mode.total : null;
                  return (
                    <Row
                      key={p.id}
                      selected={isSel}
                      label={p.label}
                      hint={hint}
                      onRemove={editing && p.custom && total != null ? () => removeSleep(total) : undefined}
                      onClick={() => {
                        sleep.set(p.mode);
                        setOpen(false);
                      }}
                    />
                  );
                })}
                {editing && (
                  <AddPresetInput
                    placeholder={t("e.g. 20")}
                    units={{ labels: [t("min"), t("hr")], factor: 60 }}
                    onAdd={addSleep}
                  />
                )}
                {sleepActive && !editing && (
                  <button
                    onClick={() => {
                      sleep.cancel();
                      setOpen(false);
                    }}
                    className="mt-1 flex h-10 w-full items-center rounded-lg px-3 text-start text-[14px] font-medium text-danger transition-colors hover:bg-danger/10"
                  >
                    {t("Cancel timer")}
                  </button>
                )}
              </Section>
            )}
          </div>
          <div className="flex items-center justify-end border-t border-white/12 px-3 py-2">
            <button
              onClick={() => setEditing((e) => !e)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-colors ${
                editing ? "bg-accent/18 text-white ring-1 ring-accent/45" : "text-white/60 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Settings2 size={13} strokeWidth={2} />
              {editing ? t("Done") : t("Customize")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Section({
  title,
  leftBorder,
  children,
}: {
  title: string;
  leftBorder?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={`p-2 ${leftBorder ? "border-s border-white/12" : ""}`}>
      <div className="px-3 pb-1.5 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.18em] text-white/50">
        {title}
      </div>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}

function Row({
  selected,
  label,
  hint,
  onClick,
  onRemove,
}: {
  selected: boolean;
  label: string;
  hint?: string;
  onClick: () => void;
  onRemove?: () => void;
}) {
  const t = useT();
  return (
    <div className="relative flex items-center">
      <button
        onClick={onClick}
        className={`flex h-10 w-full items-center justify-between rounded-lg px-3 text-start text-[14px] transition-colors ${
          selected ? "bg-accent/18 text-white ring-1 ring-accent/45" : "text-white/75 hover:bg-white/[0.08] hover:text-white"
        } ${onRemove ? "pe-10" : ""}`}
      >
        <span className={selected ? "font-medium" : ""}>{label}</span>
        {hint && !onRemove && (
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-white/50">{hint}</span>
        )}
      </button>
      {onRemove && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          aria-label={t("Remove preset")}
          className="absolute end-2 flex h-6 w-6 items-center justify-center rounded-md text-white/55 transition-colors hover:bg-danger/15 hover:text-danger"
        >
          <X size={13} strokeWidth={2.4} />
        </button>
      )}
    </div>
  );
}

function AddPresetInput({
  placeholder,
  suffix,
  units,
  onAdd,
}: {
  placeholder: string;
  suffix?: string;
  units?: { labels: [string, string]; factor: number };
  onAdd: (value: number) => boolean;
}) {
  const t = useT();
  const [val, setVal] = useState("");
  const [unit, setUnit] = useState(0);
  const submit = () => {
    const n = parseFloat(val.trim());
    if (!Number.isFinite(n)) return;
    const value = units && unit === 1 ? n * units.factor : n;
    if (onAdd(value)) setVal("");
  };
  return (
    <div className="mt-1 flex h-10 items-center gap-1.5 rounded-lg border border-white/12 bg-white/[0.04] px-2.5">
      <input
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") submit();
        }}
        placeholder={placeholder}
        inputMode="decimal"
        className="min-w-0 flex-1 bg-transparent text-[14px] text-white placeholder:text-white/40 focus:outline-none"
      />
      {units ? (
        <div className="flex items-center rounded-md bg-white/[0.06] p-0.5">
          {units.labels.map((u, i) => (
            <button
              key={u}
              onClick={() => setUnit(i)}
              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold transition-colors ${
                unit === i ? "bg-accent/18 text-white ring-1 ring-accent/45" : "text-white/55 hover:text-white"
              }`}
            >
              {u}
            </button>
          ))}
        </div>
      ) : (
        <span className="text-[12px] font-medium text-white/50">{suffix}</span>
      )}
      <button
        onClick={submit}
        aria-label={t("Add preset")}
        className="flex h-7 w-7 items-center justify-center rounded-md bg-white/10 text-white/80 transition-colors hover:bg-white/18 hover:text-white"
      >
        <Plus size={15} strokeWidth={2.4} />
      </button>
    </div>
  );
}
