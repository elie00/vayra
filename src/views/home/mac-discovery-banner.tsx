import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, Info, Play, Plus, Star } from "lucide-react";
import { useT } from "@/lib/i18n";
import { peekCachedLogo, resolveLogo } from "@/lib/logo";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { toggleWatchlist, useInWatchlist } from "@/lib/watchlist";
import type { Meta } from "@/lib/cinemeta";

export function MacDiscoveryBanner({ meta, items }: { meta?: Meta; items?: Meta[] }) {
  const t = useT();
  const { openMeta, openPicker } = useView();
  const { settings } = useSettings();
  const slides = (items?.length ? items : meta ? [meta] : []).slice(0, 5);
  const [selected, setSelected] = useState<string>();
  const [failedArtwork, setFailedArtwork] = useState<ReadonlySet<string>>(() => new Set());
  const cover = (item: Meta) =>
    [item.background, item.poster].find(url => url && !failedArtwork.has(url));
  const fail = (url: string) => setFailedArtwork(previous => new Set(previous).add(url));
  const index = Math.max(0, slides.findIndex(slide => slide.id === selected));
  const active = slides[index];
  const saved = useInWatchlist(active?.id ?? "");
  const activeRef = useRef(active);
  activeRef.current = active;
  const activeId = active?.id;
  const activeLogo = active?.logo;

  const [logoState, setLogoState] = useState<{ id: string; url?: string; failed: boolean }>(() => ({
    id: active?.id ?? "",
    url: active ? (peekCachedLogo(settings.tmdbKey, active) ?? active.logo) : undefined,
    failed: false,
  }));

  useEffect(() => {
    const current = activeRef.current;
    if (!current || !activeId) return;
    const cached = peekCachedLogo(settings.tmdbKey, current);
    if (cached) {
      setLogoState({ id: activeId, url: cached, failed: false });
      return;
    }
    setLogoState({ id: activeId, url: activeLogo, failed: false });
    let cancelled = false;
    resolveLogo(settings.tmdbKey, current)
      .then((url) => {
        if (cancelled) return;
        setLogoState((prev) =>
          prev.id === activeId && prev.failed
            ? prev
            : { id: activeId, url: url ?? activeLogo, failed: false },
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeId, activeLogo, settings.tmdbKey]);

  if (!active) return null;
  const artwork = cover(active);
  const cachedLogo = peekCachedLogo(settings.tmdbKey, active) ?? active.logo;
  const logo = logoState.id === active.id
    ? (logoState.failed ? undefined : logoState.url)
    : cachedLogo;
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
    if ((event.target as HTMLElement).closest(".feature-dots")) {
      event.currentTarget.querySelectorAll<HTMLButtonElement>(".feature-dots button")[next]?.focus();
    }
  }

  return (
    <section className="cinema-feature" data-local-keyboard aria-label={t("Discoveries")} onKeyDown={navigate}>
      {artwork && (
        <img key={artwork} className="feature-art" src={artwork} alt="" draggable={false}
          fetchPriority="high" onError={() => fail(artwork)} />
      )}
      <div className="feature-story" aria-live="polite" aria-atomic="true">
        {logo ? (
          <img
            key={logo}
            src={logo}
            alt={active.name}
            className="feature-logo"
            draggable={false}
            onError={() => setLogoState({ id: active.id, url: logo, failed: true })}
          />
        ) : (
          <h2 dir="auto" className="line-clamp-2">{active.name}</h2>
        )}
        <div className="feature-facts">
          <span>{t(active.type === "movie" ? "Movie" : "Series")}</span>
          {year && <span>{year}</span>}
          {active.genres?.slice(0, 2).map(genre => <span key={genre}>{t(genre)}</span>)}
          {active.imdbRating && <span><Star aria-hidden size={14} fill="currentColor" /> {active.imdbRating}</span>}
        </div>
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
        {slides.length > 1 && (
          <div className="feature-dots" role="group" aria-label={t("Discoveries")}>
            {slides.map((slide, i) => (
              <button
                key={slide.id}
                type="button"
                title={slide.name}
                aria-pressed={i === index}
                aria-label={slide.name}
                tabIndex={i === index ? 0 : -1}
                onClick={() => choose(i)}
              >
                <span aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
