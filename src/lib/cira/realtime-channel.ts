import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";

type Listener = () => void;

type SharedTopicEntry = {
  listeners: Set<Listener>;
  channel: RealtimeChannel | null;
  generation: number;
};

const clients = new WeakMap<SupabaseClient, Map<string, SharedTopicEntry>>();

function getTopics(client: SupabaseClient): Map<string, SharedTopicEntry> {
  let topics = clients.get(client);
  if (!topics) {
    topics = new Map();
    clients.set(client, topics);
  }
  return topics;
}

/**
 * Subscribe to the private `cira:<userId>` invalidation broadcast topic with
 * ref-counted channel sharing per `(client, userId)` so multiple subscribers
 * share one channel and one unsubscribe never tears down the others.
 * Always calls `await client.realtime?.setAuth?.()` before `.subscribe()`.
 */
export function subscribeCiraInvalidations(
  client: SupabaseClient,
  userId: string,
  onChange: () => void,
): () => void {
  const topics = getTopics(client);
  let entry = topics.get(userId);
  if (!entry) {
    entry = { listeners: new Set(), channel: null, generation: 0 };
    topics.set(userId, entry);
  }

  const listener: Listener = () => onChange();
  const isFirst = entry.listeners.size === 0;
  entry.listeners.add(listener);

  if (isFirst && !entry.channel) {
    const currentEntry = entry;
    const generation = ++currentEntry.generation;
    void (async () => {
      try {
        await client.realtime?.setAuth?.();
      } catch {
        // Proceed so subscription error/retry handling runs normally.
      }
      if (
        topics.get(userId) !== currentEntry ||
        currentEntry.generation !== generation ||
        currentEntry.listeners.size === 0
      ) {
        return;
      }
      const channel = client
        .channel(`cira:${userId}`, { config: { private: true } })
        .on("broadcast", { event: "changed" }, () => {
          for (const cb of [...currentEntry.listeners]) {
            cb();
          }
        })
        .subscribe();
      currentEntry.channel = channel;
    })();
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    const currentEntry = topics.get(userId);
    if (!currentEntry) return;
    currentEntry.listeners.delete(listener);
    if (currentEntry.listeners.size > 0) return;

    currentEntry.generation += 1;
    topics.delete(userId);
    const channel = currentEntry.channel;
    currentEntry.channel = null;
    if (channel) {
      void client.removeChannel(channel);
    }
  };
}
