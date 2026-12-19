import previewPoster1 from "@/assets/preview/poster1.webp";
import previewPoster2 from "@/assets/preview/poster2.webp";
import previewPoster3 from "@/assets/preview/poster3.webp";
import previewPoster4 from "@/assets/preview/poster4.webp";
import { HarborMark } from "@/components/icons/harbor-mark";

const RAIL_PILLS = [
  { key: "home", width: "w-10" },
  { key: "discover", width: "w-9" },
  { key: "movies", width: "w-8" },
  { key: "shows", width: "w-8" },
  { key: "addons", width: "w-9" },
];

/**
 * Miniature dark-marine VAYRA home layout preview used in Onboarding and
 * Settings -> Library so those cards never display legacy screenshots.
 */
export function HomeModeArtwork({ mode }: { mode: "harbor" | "classic" }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 flex select-none overflow-hidden bg-[#0c141b]"
    >
      <div className="flex w-[26%] min-w-[74px] shrink-0 flex-col gap-2 border-r border-white/[0.06] bg-[#091017] px-2 py-2.5">
        <div className="flex items-center gap-1 pb-1">
          <HarborMark className="h-3 w-3 shrink-0 text-white" />
          <span className="whitespace-nowrap text-[8.5px] font-semibold tracking-[0.08em] text-white/90">
            VAYRA
          </span>
        </div>
        {RAIL_PILLS.map((pill, i) => {
          const active = mode === "harbor" && i === 0;
          return (
            <div
              key={pill.key}
              className={`flex items-center gap-1.5 rounded-full px-1.5 py-1 ${
                active ? "bg-white/[0.12]" : ""
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  active ? "bg-white/90" : "bg-white/25"
                }`}
              />
              <span
                className={`h-1 rounded-full ${pill.width} ${
                  active ? "bg-white/80" : "bg-white/20"
                }`}
              />
            </div>
          );
        })}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-2.5 p-2.5">
        {mode === "harbor" ? (
          <>
            <div className="relative h-[68%] w-full overflow-hidden rounded-lg bg-[#111f2c] ring-1 ring-white/10">
              <img
                src={previewPoster1}
                alt=""
                draggable={false}
                className="h-full w-full object-cover object-top"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0c141b] via-[#0c141b]/45 to-transparent" />
              <div className="absolute inset-x-2.5 bottom-2 flex flex-col gap-1.5">
                <span className="flex items-center gap-1 text-[7px] font-semibold uppercase tracking-[0.2em] text-white/80">
                  <HarborMark className="h-2 w-2 text-accent" />
                  VAYRA
                </span>
                <span className="h-2 w-24 rounded-full bg-white/85" />
                <div className="flex items-center gap-1.5">
                  <span className="h-3.5 w-11 rounded-full bg-white/95" />
                  <span className="h-3.5 w-3.5 rounded-full border border-white/25 bg-white/15" />
                </div>
                <div className="flex items-center justify-center gap-1 pt-0.5">
                  <span className="h-0.5 w-3 rounded-full bg-white/90" />
                  <span className="h-0.5 w-1.5 rounded-full bg-white/30" />
                  <span className="h-0.5 w-1.5 rounded-full bg-white/30" />
                </div>
              </div>
            </div>
            <div className="grid flex-1 grid-cols-3 gap-1.5 overflow-hidden">
              {[previewPoster2, previewPoster3, previewPoster4].map((src, idx) => (
                <div
                  key={idx}
                  className="overflow-hidden rounded-md bg-[#111f2c] ring-1 ring-white/10"
                >
                  <img
                    src={src}
                    alt=""
                    draggable={false}
                    className="h-full w-full object-cover object-top"
                  />
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-1">
              <span className="h-1.5 w-16 rounded-full bg-white/55" />
              <div className="grid grid-cols-3 gap-1.5">
                {[previewPoster1, previewPoster2, previewPoster3].map((src, idx) => (
                  <div
                    key={idx}
                    className="relative aspect-[16/9] overflow-hidden rounded-md bg-[#111f2c] ring-1 ring-white/10"
                  >
                    <img
                      src={src}
                      alt=""
                      draggable={false}
                      className="h-full w-full object-cover object-center"
                    />
                    <div className="absolute inset-x-0 bottom-0 h-[3px] bg-black/55">
                      <div
                        className="h-full bg-accent"
                        style={{ width: idx === 0 ? "62%" : idx === 1 ? "38%" : "22%" }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-hidden">
              <span className="h-1.5 w-12 rounded-full bg-white/55" />
              <div className="grid flex-1 grid-cols-4 gap-1.5 overflow-hidden">
                {[previewPoster1, previewPoster2, previewPoster3, previewPoster4].map(
                  (src, idx) => (
                    <div
                      key={idx}
                      className="overflow-hidden rounded-md bg-[#111f2c] ring-1 ring-white/10"
                    >
                      <img
                        src={src}
                        alt=""
                        draggable={false}
                        className="h-full w-full object-cover object-top"
                      />
                    </div>
                  ),
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
