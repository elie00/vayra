import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { subscribeCiraInvalidations } from "@/lib/cira/realtime-channel";
import { useTogether } from "@/lib/together/provider";
import type { SyncTransport } from "@/lib/together/sync/transport";
import { WebSocketTransport } from "@/lib/together/sync/websocket-transport";
import { getVayraSupabaseClient, useVayraAccount } from "@/lib/vayra-account";
import { VaraError } from "./errors";
import { createVaraRepository } from "./repository";
import type {
  VaraRemoteRoom,
  VaraRepository,
  VaraRoomInvitation,
} from "./types";

export type VaraStatus =
  | "loading"
  | "unavailable"
  | "signedOut"
  | "restricted"
  | "ready"
  | "error";

type VaraValue = {
  status: VaraStatus;
  repo: VaraRepository | null;
  rooms: VaraRemoteRoom[];
  invitations: VaraRoomInvitation[];
  activeRoom: VaraRemoteRoom | null;
  pendingLinkCode: string | null;
  syncConflict: boolean;
  transport: SyncTransport | null;
  refresh: () => Promise<void>;
  activateRoom: (room: VaraRemoteRoom) => void;
  leaveActiveRoom: () => Promise<void>;
  closeActiveRoom: () => Promise<void>;
  presentLink: (code: string) => void;
  clearPendingLink: () => void;
};

const VaraContext = createContext<VaraValue | null>(null);

export function useVara(): VaraValue {
  const value = useContext(VaraContext);
  if (!value) throw new Error("useVara outside VaraProvider");
  return value;
}

export function VaraProvider({ children }: { children: ReactNode }) {
  const { user } = useVayraAccount();
  const { clientId, snapshot: togetherSnapshot } = useTogether();
  const [status, setStatus] = useState<VaraStatus>("loading");
  const [client, setClient] = useState<SupabaseClient | null>(null);
  const [repo, setRepo] = useState<VaraRepository | null>(null);
  const [rooms, setRooms] = useState<VaraRemoteRoom[]>([]);
  const [invitations, setInvitations] = useState<VaraRoomInvitation[]>([]);
  const [activeRoom, setActiveRoom] = useState<VaraRemoteRoom | null>(null);
  const [pendingLinkCode, setPendingLinkCode] = useState<string | null>(null);
  const userId = user?.id ?? null;
  const betaAccess = user?.app_metadata?.cira_beta === true;
  const syncConflict = togetherSnapshot.state === "joined";

  useEffect(() => {
    let cancelled = false;
    setClient(null);
    setRepo(null);
    setRooms([]);
    setInvitations([]);
    setActiveRoom(null);
    setPendingLinkCode(null);
    if (!userId) {
      setStatus("signedOut");
      return;
    }
    if (!betaAccess) {
      setStatus("restricted");
      return;
    }
    setStatus("loading");
    void getVayraSupabaseClient()
      .then((nextClient) => {
        if (cancelled) return;
        if (!nextClient) {
          setStatus("unavailable");
          return;
        }
        setClient(nextClient);
        setRepo(createVaraRepository(nextClient));
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [userId, betaAccess]);

  const transport = useMemo(() => {
    if (!client || !repo || !userId) return null;
    return new WebSocketTransport({ client, repository: repo, userId, clientId });
  }, [client, repo, userId, clientId]);

  useEffect(() => () => transport?.close(), [transport]);

  const repoRef = useRef(repo);
  repoRef.current = repo;
  const refreshSeqRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!repo) return;
    const seq = ++refreshSeqRef.current;
    try {
      const [nextRooms, nextInvitations] = await Promise.all([
        repo.listRooms(),
        repo.listInvitations(),
      ]);
      if (repoRef.current !== repo || seq !== refreshSeqRef.current) return;
      setRooms(nextRooms);
      setInvitations(nextInvitations);
      setActiveRoom((current) =>
        current ? nextRooms.find((room) => room.id === current.id) ?? null : null,
      );
      setStatus("ready");
    } catch (error) {
      if (repoRef.current !== repo || seq !== refreshSeqRef.current) return;
      // A signed-in beta account may not have chosen its CIRA handle yet.
      // That is an empty VARA state, not a service failure.
      if (error instanceof VaraError && error.code === "PROFILE_REQUIRED") {
        setRooms([]);
        setInvitations([]);
        setStatus("ready");
        return;
      }
      setStatus("error");
    }
  }, [repo]);

  useEffect(() => {
    if (repo) void refresh();
  }, [repo, refresh]);

  // The server already emits an empty `changed` ping on the private CIRA
  // per-user topic for room admissions, removals and invitations.
  useEffect(() => {
    if (!client || !userId) return;
    return subscribeCiraInvalidations(client, userId, () => void refresh());
  }, [client, userId, refresh]);

  const activateRoom = useCallback((room: VaraRemoteRoom) => {
    if (!transport) return;
    if (syncConflict) throw new VaraError("VARA_SYNC_CONFLICT");
    setActiveRoom((current) => {
      if (current && current.id !== room.id) transport.leave(current.id);
      return room;
    });
    transport.join(room.id);
  }, [transport, syncConflict]);

  useEffect(() => {
    if (!activeRoom || !transport) return;
    if (syncConflict) transport.leave(activeRoom.id);
    else transport.join(activeRoom.id);
  }, [activeRoom, transport, syncConflict]);

  // TTL expiry has no server sweeper and fires no `changed` ping, so a dead room
  // would linger in the list as "joinable". Prune expired rooms from local state
  // when their earliest expiry elapses (client-only, no server call).
  useEffect(() => {
    const all = activeRoom ? [...rooms, activeRoom] : rooms;
    const times = all
      .map((room) => Date.parse(room.expiresAt))
      .filter((ms) => Number.isFinite(ms));
    if (times.length === 0) return;
    const soonest = Math.min(...times);
    const prune = () => {
      const now = Date.now();
      setRooms((prev) => {
        const next = prev.filter((room) => Date.parse(room.expiresAt) > now);
        // Preserve the reference when nothing expired, else the effect (keyed on
        // `rooms`) would re-run on every tick and loop.
        return next.length === prev.length ? prev : next;
      });
      setActiveRoom((current) =>
        current && Date.parse(current.expiresAt) <= now ? null : current,
      );
    };
    const id = window.setTimeout(prune, Math.max(0, soonest - Date.now()) + 500);
    return () => window.clearTimeout(id);
  }, [rooms, activeRoom]);

  const leaveActiveRoom = useCallback(async () => {
    const room = activeRoom;
    if (!room || !transport || !repo) return;
    setActiveRoom(null);
    transport.leave(room.id);
    try {
      await repo.leaveRoom(room.id);
    } catch (error) {
      if (repoRef.current === repo) {
        setActiveRoom(room);
        transport.join(room.id);
      }
      throw error;
    }
    if (repoRef.current !== repo) return;
    await refresh();
  }, [activeRoom, transport, repo, refresh]);

  const closeActiveRoom = useCallback(async () => {
    const room = activeRoom;
    if (!room || !transport || !repo) return;
    setActiveRoom(null);
    transport.leave(room.id);
    try {
      await repo.closeRoom(room.id);
    } catch (error) {
      if (repoRef.current === repo) {
        setActiveRoom(room);
        transport.join(room.id);
      }
      throw error;
    }
    if (repoRef.current !== repo) return;
    await refresh();
  }, [activeRoom, transport, repo, refresh]);

  const presentLink = useCallback((code: string) => setPendingLinkCode(code), []);
  const clearPendingLink = useCallback(() => setPendingLinkCode(null), []);

  const value = useMemo<VaraValue>(() => ({
    status,
    repo,
    rooms,
    invitations,
    activeRoom,
    pendingLinkCode,
    syncConflict,
    transport,
    refresh,
    activateRoom,
    leaveActiveRoom,
    closeActiveRoom,
    presentLink,
    clearPendingLink,
  }), [
    status,
    repo,
    rooms,
    invitations,
    activeRoom,
    pendingLinkCode,
    syncConflict,
    transport,
    refresh,
    activateRoom,
    leaveActiveRoom,
    closeActiveRoom,
    presentLink,
    clearPendingLink,
  ]);

  return <VaraContext.Provider value={value}>{children}</VaraContext.Provider>;
}
