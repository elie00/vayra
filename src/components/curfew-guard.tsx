import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HarborMark } from "@/components/icons/harbor-mark";
import { loadCurfew, saveCurfew, type CurfewRecord } from "@/lib/curfew";
import { useT } from "@/lib/i18n";
import { verifyProfilePassword } from "@/lib/profile-password";
import { useProfiles, type Profile } from "@/lib/profiles";
import { useView } from "@/lib/view";

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function isProfileCurfewLocked(profile: Profile | null | undefined): boolean {
  const limit = profile?.kid?.curfewMinutes ?? null;
  if (!profile?.id || !limit) return false;
  const rec = loadCurfew(profile.id);
  return !rec.unlocked && rec.seconds >= limit * 60;
}

export function CurfewGuard() {
  const { profiles, activeProfile, selectProfile } = useProfiles();
  const { player, exitPlayer } = useView();
  const profileId = activeProfile?.id ?? null;
  const limit = activeProfile?.kid?.curfewMinutes ?? null;

  const [rec, setRec] = useState<CurfewRecord>(() =>
    profileId ? loadCurfew(profileId) : { date: "", seconds: 0, unlocked: false },
  );

  useEffect(() => {
    if (profileId) setRec(loadCurfew(profileId));
  }, [profileId]);

  const locked = !!limit && !rec.unlocked && rec.seconds >= limit * 60;

  useEffect(() => {
    if (!profileId || !limit) return;
    const scheduleMidnightReset = () => {
      const now = new Date();
      const nextMidnight = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + 1,
        0,
        0,
        0,
        50,
      );
      const delay = Math.max(100, nextMidnight.getTime() - now.getTime());
      return window.setTimeout(() => {
        setRec(loadCurfew(profileId));
        midnightTimer = scheduleMidnightReset();
      }, delay);
    };
    let midnightTimer = scheduleMidnightReset();
    const onWake = () => {
      if (!document.hidden && rec.date !== todayKey()) {
        setRec(loadCurfew(profileId));
      }
    };
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("focus", onWake);
    return () => {
      window.clearTimeout(midnightTimer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("focus", onWake);
    };
  }, [profileId, limit, rec.date]);

  useEffect(() => {
    if (!profileId || !limit || locked || !player) return;
    let latest: CurfewRecord | null = null;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      const today = todayKey();
      setRec((r) => {
        const rolledOver = r.date !== today;
        const base = rolledOver ? { date: today, seconds: 0, unlocked: false } : r;
        const next = { ...base, seconds: base.seconds + 1 };
        latest = next;
        // Persist on day rollover, every 15s, or immediately when hitting the limit.
        if (rolledOver || next.seconds % 15 === 0 || next.seconds >= limit * 60) {
          saveCurfew(profileId, next);
        }
        return next;
      });
    }, 1000);
    return () => {
      window.clearInterval(id);
      if (latest) saveCurfew(profileId, latest);
    };
  }, [profileId, limit, locked, player]);

  useEffect(() => {
    if (locked && player) exitPlayer();
  }, [locked, player, exitPlayer]);

  if (!locked || !profileId || !activeProfile) return null;

  const switchTargets = profiles
    .filter((p) => p.id !== activeProfile.id)
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));

  return (
    <CurfewLockdown
      profile={activeProfile}
      switchTargets={switchTargets}
      onUnlock={() => {
        const next = { ...rec, unlocked: true };
        saveCurfew(profileId, next);
        setRec(next);
      }}
      onSelectProfile={selectProfile}
    />
  );
}

function CurfewLockdown({
  profile,
  switchTargets,
  onUnlock,
  onSelectProfile,
}: {
  profile: Profile;
  switchTargets: Profile[];
  onUnlock: () => void;
  onSelectProfile: (id: string, opts?: { unlocked?: boolean }) => void;
}) {
  const t = useT();
  const hash = profile.kid?.parentPinHash ?? null;
  const [pin, setPin] = useState("");
  const [error, setError] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [targetForPin, setTargetForPin] = useState<Profile | null>(null);
  const [targetPin, setTargetPin] = useState("");
  const [targetPinError, setTargetPinError] = useState(false);
  const targetPinInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (switching && targetForPin) {
      targetPinInputRef.current?.focus();
    }
  }, [switching, targetForPin]);

  const submit = async (val: string) => {
    if (!hash) return;
    const ok = await verifyProfilePassword(val, hash);
    if (ok) {
      onUnlock();
    } else {
      setError(true);
      setPin("");
      window.setTimeout(() => setError(false), 600);
    }
  };

  const submitTargetPin = async (val: string) => {
    if (!targetForPin?.passwordHash) return;
    const ok = await verifyProfilePassword(val, targetForPin.passwordHash);
    if (ok) {
      onSelectProfile(targetForPin.id, { unlocked: true });
    } else {
      setTargetPinError(true);
      setTargetPin("");
      window.setTimeout(() => setTargetPinError(false), 600);
    }
  };

  const handleSwitchClick = () => {
    if (switchTargets.length === 0) return;
    if (switchTargets.length === 1) {
      const only = switchTargets[0];
      if (!only.passwordHash) {
        onSelectProfile(only.id);
        return;
      }
      setTargetForPin(only);
      setTargetPin("");
      setSwitching(true);
      return;
    }
    setTargetForPin(null);
    setTargetPin("");
    setSwitching(true);
  };

  return createPortal(
    <div
      data-curfew-lock="true"
      className="fixed inset-0 z-[300] flex flex-col items-center justify-center overflow-hidden bg-gradient-to-b from-[#3aa6c4] via-[#1c789f] to-[#0a3d5c] px-8 text-center text-white"
    >
      <Bubbles />
      <div className="curfew-bob pointer-events-none absolute bottom-[14%] left-[8%]">
        <img
          src="/kids/doodles/liloctored.png"
          alt=""
          draggable={false}
          className="h-24 w-auto opacity-80"
        />
      </div>
      <img
        src="/kids/doodles/lilpurpocto.png"
        alt=""
        draggable={false}
        className="pointer-events-none absolute bottom-[10%] right-[10%] h-20 w-auto opacity-70"
      />

      <HarborMark className="curfew-sail relative h-24 w-24" />
      <h1 className="relative mt-4 font-display text-[clamp(40px,7vw,72px)] font-bold leading-none tracking-tight drop-shadow-[0_3px_12px_rgba(0,0,0,0.35)]">
        {t("Time's up!")}
      </h1>
      <p className="relative mt-4 max-w-md text-[18px] font-medium leading-relaxed text-white/90">
        {t(
          "The ship is sailing away. Thanks for watching with VAYRA, it's time to listen to your grown-ups.",
        )}
      </p>

      {switching ? (
        <div className="relative mt-8 flex flex-col items-center gap-4">
          {targetForPin ? (
            <>
              <p className="text-[15px] font-medium text-white/90">
                {t("Enter {name}'s PIN", { name: targetForPin.name })}
              </p>
              <input
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                ref={targetPinInputRef}
                value={targetPin}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "").slice(0, 4);
                  setTargetPin(v);
                  if (v.length === 4) void submitTargetPin(v);
                }}
                placeholder="••••"
                className={`h-14 w-44 rounded-2xl border-2 bg-white/15 text-center text-[28px] font-bold tracking-[0.4em] text-white placeholder-white/40 outline-none transition-colors ${
                  targetPinError ? "curfew-shake border-red-300" : "border-white/40 focus:border-white"
                }`}
              />
            </>
          ) : (
            <div className="flex flex-wrap justify-center gap-3">
              {switchTargets.map((target) => (
                <button
                  key={target.id}
                  type="button"
                  onClick={() => {
                    if (target.passwordHash) {
                      setTargetForPin(target);
                      setTargetPin("");
                    } else {
                      onSelectProfile(target.id);
                    }
                  }}
                  className="flex h-11 items-center gap-2 rounded-full bg-white/15 px-5 text-[14px] font-bold text-white ring-1 ring-white/30 transition-colors hover:bg-white/25"
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: target.color }}
                  />
                  {target.name}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setSwitching(false);
              setTargetForPin(null);
              setTargetPin("");
            }}
            className="h-10 rounded-full bg-white/10 px-5 text-[13px] font-semibold text-white/85 ring-1 ring-white/25 transition-colors hover:bg-white/20"
          >
            {t("Back")}
          </button>
        </div>
      ) : (
        <>
          {hash ? (
            <div className="relative mt-9 flex flex-col items-center gap-3">
              <input
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={4}
                autoFocus
                value={pin}
                onChange={(e) => {
                  const v = e.target.value.replace(/\D/g, "").slice(0, 4);
                  setPin(v);
                  if (v.length === 4) void submit(v);
                }}
                placeholder="••••"
                className={`h-14 w-44 rounded-2xl border-2 bg-white/15 text-center text-[28px] font-bold tracking-[0.4em] text-white placeholder-white/40 outline-none transition-colors ${
                  error ? "curfew-shake border-red-300" : "border-white/40 focus:border-white"
                }`}
              />
              <span className="text-[13px] text-white/75">
                {t("A grown-up can enter the parent PIN to keep watching.")}
              </span>
            </div>
          ) : switchTargets.length > 0 ? (
            <p className="relative mt-8 text-[14px] text-white/80">
              {t("Ask a grown-up to switch profiles.")}
            </p>
          ) : null}

          {switchTargets.length > 0 && (
            <button
              type="button"
              onClick={handleSwitchClick}
              className="relative mt-7 h-11 rounded-full bg-white/15 px-6 text-[14px] font-bold text-white ring-1 ring-white/30 transition-colors hover:bg-white/25"
            >
              {t("Switch profile")}
            </button>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}

const BUBBLES = [
  { left: 8, size: 14 },
  { left: 22, size: 9 },
  { left: 38, size: 18 },
  { left: 56, size: 11 },
  { left: 70, size: 15 },
  { left: 84, size: 10 },
  { left: 93, size: 13 },
];

function Bubbles() {
  return (
    <div className="pointer-events-none absolute inset-0">
      {BUBBLES.map((b, i) => (
        <span
          key={i}
          className="curfew-bubble absolute bottom-0 rounded-full bg-white/25"
          style={{
            left: `${b.left}%`,
            width: `${b.size}px`,
            height: `${b.size}px`,
            animationDelay: `-${(1 + ((i * 1.7) % 6)).toFixed(1)}s`,
            animationDuration: `${6 + (i % 4)}s`,
          }}
        />
      ))}
    </div>
  );
}
