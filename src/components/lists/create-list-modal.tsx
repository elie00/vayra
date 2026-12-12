import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { createList, MAX_LISTS, useCustomLists } from "@/lib/custom-lists";
import { useT } from "@/lib/i18n";
import { emitListToast } from "./list-toast";

export function CreateListModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const t = useT();
  const lists = useCustomLists();
  const [name, setName] = useState("");
  const atMax = lists.length >= MAX_LISTS;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || atMax) return;
    const id = createList(trimmed);
    if (!id) return;
    emitListToast(t('Created "{name}"', { name: trimmed }));
    onCreated?.(id);
    onClose();
  };

  return createPortal(
    <div className="animate-fade-in fixed inset-0 z-[230] flex items-center justify-center bg-canvas/80 backdrop-blur-md">
      <button
        type="button"
        aria-label={t("Close")}
        tabIndex={-1}
        onClick={onClose}
        className="absolute inset-0 cursor-default"
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("New list")}
        onSubmit={submit}
        className="animate-modal-in relative z-10 flex w-[min(92vw,380px)] flex-col gap-5 rounded-2xl border border-edge/70 bg-elevated/95 p-7 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.6)] backdrop-blur-2xl"
      >
        <div className="flex flex-col gap-1.5">
          <h2 className="font-display text-[22px] font-medium tracking-tight text-ink">
            {t("New list")}
          </h2>
          <p className="text-[13px] leading-snug text-ink-muted">
            {t("Group the movies and shows you want to keep close.")}
          </p>
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] font-medium uppercase tracking-[0.12em] text-ink-subtle">
            {t("List name")}
          </span>
          <input
            value={name}
            autoFocus
            maxLength={60}
            disabled={atMax}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("Weekend watchlist")}
            spellCheck={false}
            className="h-11 w-full rounded-xl border border-edge/70 bg-canvas/75 px-3.5 text-[14px] text-ink outline-none transition-colors placeholder:text-ink-subtle focus:border-accent disabled:opacity-50"
          />
        </label>

        {atMax && (
          <p className="rounded-lg bg-danger/12 px-3 py-2 text-[12.5px] text-danger">
            {t("You have reached {max} lists. Remove one to make room.", { max: MAX_LISTS })}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 items-center rounded-xl px-4 text-[13px] font-medium text-ink-subtle transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            {t("Cancel")}
          </button>
          <button
            type="submit"
            disabled={!name.trim() || atMax}
            className="flex h-11 items-center rounded-xl bg-accent px-5 text-[14px] font-semibold text-canvas transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-accent/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {t("Create")}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
