import { ChevronRight } from "lucide-react";
import { CollectionCard } from "@/components/collection-card";
import { COLLECTIONS_CATALOG } from "@/lib/collections-catalog";
import { useT } from "@/lib/i18n";
import { isMobileTauri } from "@/lib/platform";
import { useSettings } from "@/lib/settings";
import { useView } from "@/lib/view";
import { Row } from "./row";

export function CollectionsRow() {
  const { settings } = useSettings();
  const { openCollections } = useView();
  const t = useT();
  if (!settings.tmdbKey) return null;
  return (
    <Row
      title={
        <button
          type="button"
          onClick={openCollections}
          className="group/see inline-flex items-center gap-1.5 text-ink transition-colors hover:text-ink-muted"
        >
          {t("Collections")}
          <ChevronRight
            size={15}
            strokeWidth={2.2}
            className="dir-icon text-ink-subtle opacity-0 transition-opacity duration-200 group-hover/see:opacity-100"
          />
        </button>
      }
      min={isMobileTauri() ? 270 : 350}
      shape="banner"
      arrowsAlways
      scrollKey="home:collections"
    >
      {COLLECTIONS_CATALOG.slice(0, 30).map((c, idx) => (
        <CollectionCard key={`${c.id}-${c.name}`} id={c.id} name={c.name} eager={idx < 6} />
      ))}
    </Row>
  );
}
