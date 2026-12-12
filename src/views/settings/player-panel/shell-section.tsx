import { PLAYER_SHELLS } from "@/lib/player-shells/registry";
import { useSettings } from "@/lib/settings";
import { useT } from "@/lib/i18n";

export function ShellSection() {
  const t = useT();
  const { settings, update } = useSettings();
  return (
    <div className="flex flex-col gap-2.5">
      {PLAYER_SHELLS.map((shell) => {
        const selected = settings.playerShellId === shell.id;
        return (
          <button
            aria-pressed={selected}
            key={shell.id}
            type="button"
            onClick={() => update({ playerShellId: shell.id })}
            className={`flex items-start gap-3.5 rounded-2xl border px-5 py-4 text-start transition-colors ${
              selected
                ? "border-accent/60 bg-accent/10"
                : "border-edge-soft bg-canvas/40 hover:border-edge hover:bg-canvas/60"
            }`}
          >
            <span
              className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                selected ? "border-accent" : "border-edge"
              }`}
            >
              {selected && <span className="h-2.5 w-2.5 rounded-full bg-accent" />}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-[15px] font-semibold text-ink">{t(shell.name)}</span>
              <span className="text-[12.5px] leading-snug text-ink-muted">{t(shell.description)}</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}
