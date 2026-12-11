import { useState, type KeyboardEvent } from "react";
import { ArrowUpRight, Check, ChevronLeft, ChevronRight, Info, Play, Plus, Star } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useView } from "@/lib/view";
import { toggleWatchlist, useInWatchlist } from "@/lib/watchlist";
import type { Meta } from "@/lib/cinemeta";

export function MacDiscoveryBanner({ meta, items }: { meta?: Meta; items?: Meta[] }) {
  const t = useT();
  const { openMeta, openPicker, setView } = useView();
  const slides = (items?.length ? items : meta ? [meta] : []).slice(0, 5);
  const [selected, setSelected] = useState<string>();
  const [failedArtwork, setFailedArtwork] = useState<ReadonlySet<string>>(() => new Set());
  const cover = (item: Meta) =>
    [item.background, item.poster].find(url => url && !failedArtwork.has(url));
  const fail = (url: string) => setFailedArtwork(previous => new Set(previous).add(url));
  const index = Math.max(0, slides.findIndex(slide => slide.id === selected));
  const active = slides[index];
  const saved = useInWatchlist(active?.id ?? "");
  if (!active) return null;
  const artwork = cover(active);
  const year = active.releaseInfo?.slice(0, 4);
  const choose = (position: number) => setSelected(slides[(position + slides.length) % slides.length].id);
  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const direction = document.dir === "rtl" ? -1 : 1;
    const names: Record<string, number> = {
      ArrowLeft: index - direction, ArrowRight: index + direction, Home: 0, End: slides.length - 1,
    };
    if (!Object.hasOwn(names, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const next = (names[event.key] + slides.length) % slides.length;
    choose(next);
    if ((event.target as HTMLElement).closest(".feature-frames")) {
      event.currentTarget.querySelectorAll<HTMLButtonElement>(".feature-frames button")[next]?.focus();
    }
  }

  return (
    <section className="cinema-feature" data-local-keyboard aria-label={t("Discoveries")} onKeyDown={navigate}>
      {artwork && (
        <img key={artwork} className="feature-art" src={artwork} alt="" draggable={false}
          fetchPriority="high" onError={() => fail(artwork)} />
      )}
      <div className="feature-heading">
        <span className="feature-caption">{t("Tonight on VAYRA")}</span>
        <button type="button" className="feature-browse" onClick={() => setView("discover")}>
          {t("Explore")} <ArrowUpRight size={16} aria-hidden />
        </button>
      </div>
      <div className="feature-story" aria-live="polite" aria-atomic="true">
        <h2 dir="auto" className="line-clamp-2">{active.name}</h2>
        <div className="feature-facts">
          {active.imdbRating && <span><Star aria-hidden size={14} fill="currentColor" /> {active.imdbRating}</span>}
          {year && <span>{year}</span>}
          {active.genres?.slice(0, 2).map(genre => <span key={genre}>{t(genre)}</span>)}
        </div>
        {active.description && <p className="line-clamp-2" dir="auto">{active.description}</p>}
      </div>
      <div className="feature-controls">
        <div className="feature-actions">
          {active.type === "movie" && (
            <button type="button" className="feature-primary" onClick={() => openPicker(active, undefined, { autoPlay: true, resume: true })}>
              <Play size={16} aria-hidden fill="currentColor" />{t("Play")}
            </button>
          )}
          <button type="button" className={active.type === "movie" ? "feature-detail" : "feature-primary"} onClick={() => openMeta(active)}>
            <Info size={17} aria-hidden />{t("View details")}
          </button>
          <button type="button" aria-pressed={saved} title={saved ? t("In Watchlist") : t("Add to Watchlist")}
            aria-label={saved ? t("In Watchlist") : t("Add to Watchlist")}
            onClick={() => toggleWatchlist({ id: active.id, name: active.name, type: active.type, poster: active.poster })}>
            {saved ? <Check size={19} /> : <Plus size={19} />}
          </button>
        </div>
        {slides.length > 1 && <div className="feature-pager">
          <div className="feature-frames" role="group" aria-label={t("Discoveries")}>
            {slides.map((slide, i) => <button key={slide.id} type="button" title={slide.name}
              aria-pressed={i === index} aria-label={slide.name} tabIndex={i === index ? 0 : -1} onClick={() => choose(i)}>
              {cover(slide)
                ? <img src={cover(slide)} loading="lazy" alt="" onError={e => fail(e.currentTarget.getAttribute("src")!)} />
                : <span>{i + 1}</span>}
            </button>)}
          </div>
          <button type="button" aria-label={t("common.previous")} onClick={() => choose(index - 1)}><ChevronLeft className="dir-icon" size={17} /></button>
          <span className="tabular-nums">{String(index + 1).padStart(2, "0")} / {String(slides.length).padStart(2, "0")}</span>
          <button type="button" aria-label={t("common.next")} onClick={() => choose(index + 1)}><ChevronRight className="dir-icon" size={17} /></button>
        </div>}
      </div>
    </section>
  );
}
