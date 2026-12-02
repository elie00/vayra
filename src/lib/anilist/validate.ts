import { createSingleflight } from "@/lib/tracker-shared";
import { AnilistApiError } from "./client";
import { fetchViewer } from "./queries";
import { getSession, setSession } from "./session";

export const validateAnilistSession = createSingleflight(async () => {
  const session = getSession();
  if (!session) return;
  try {
    const viewer = await fetchViewer(session.accessToken);
    if (viewer.avatar && viewer.avatar !== session.avatar) {
      setSession({ ...session, avatar: viewer.avatar });
    }
  } catch (e) {
    if (e instanceof AnilistApiError && e.status === 401) setSession(null);
  }
});
