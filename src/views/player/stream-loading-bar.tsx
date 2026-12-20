// A torrent can have hundreds of megabytes without the particular piece needed
// to open the video. Only the player knows when startup has actually finished.
export function StreamLoadingBar({ label, done }: { label: string; done: boolean }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={done ? 100 : undefined}
      className="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-white/12"
    >
      <div className={done
        ? "h-full w-full rounded-full bg-white"
        : "h-full w-2/5 rounded-full bg-white/85 motion-safe:animate-[stremio-progress_1.4s_ease-in-out_infinite] motion-reduce:mx-auto"}
      />
    </div>
  );
}
