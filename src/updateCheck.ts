import { useEffect, useRef, useState } from "react";
import { check, type Update } from "@tauri-apps/plugin-updater";

const EVERY = 30 * 60_000;
/** Coming back to the window looks again, but not on every click back in. */
const REST = 5 * 60_000;

/**
 * Looks for a newer release now, every half hour, and when the window comes
 * back into use: a computer that slept missed its half hours. Offline, or with
 * no release yet, the look fails and the shop is not told: nothing is wrong
 * with the copy they have.
 *
 * `onFound` hears each new version once; `first` is true for the look at start.
 */
export function watchForUpdates<T extends { version: string }>(
  look: () => Promise<T | null>,
  onFound: (update: T, first: boolean) => void,
  target: Pick<EventTarget, "addEventListener" | "removeEventListener">,
): () => void {
  let stopped = false;
  let looking = false;
  let last = 0;
  let known: string | null = null;

  const run = async (first: boolean) => {
    if (looking) return;
    looking = true;
    last = Date.now();
    try {
      const update = await look();
      if (stopped || !update || update.version === known) return;
      known = update.version;
      onFound(update, first);
    } catch {
      // Tried again at the next look.
    } finally {
      looking = false;
    }
  };

  const onReturn = () => {
    if (Date.now() - last >= REST) void run(false);
  };

  void run(true);
  const timer = setInterval(() => void run(false), EVERY);
  target.addEventListener("focus", onReturn);
  return () => {
    stopped = true;
    clearInterval(timer);
    target.removeEventListener("focus", onReturn);
  };
}

/**
 * The newer release, once there is one, and whether its prompt is open. Only
 * the look at start opens the prompt by itself; one found later waits behind
 * the sidebar's button, so it never lands on top of work in progress.
 */
export function useUpdate() {
  const [update, setUpdate] = useState<Update | null>(null);
  const [asking, setAsking] = useState(false);
  // An open prompt may be installing: the version it holds stays put.
  const askingNow = useRef(asking);
  askingNow.current = asking;
  const next = useRef<Update | null>(null);

  useEffect(
    () =>
      watchForUpdates(
        // A look that never answers would hold up every later one. This limits
        // only the look, not the download.
        () => check({ timeout: 30_000 }),
        (found, first) => {
          if (askingNow.current) {
            next.current = found;
            return;
          }
          setUpdate(found);
          if (first) setAsking(true);
        },
        window,
      ),
    [],
  );

  return {
    update,
    asking,
    ask: () => setAsking(true),
    dismiss: () => {
      setAsking(false);
      if (next.current) setUpdate(next.current);
      next.current = null;
    },
  };
}
