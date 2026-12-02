"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ActionState } from "@/lib/runs/types";
import type { ActionResultResponse } from "@/lib/actions/results";

export interface ResultSlot {
  status: "loading" | "ready" | "error";
  result?: ActionResultResponse;
  error?: string;
}

/** Actions whose results the dashboard loads itself elsewhere (map, pages, forms). */
const SKIP = new Set(["discover", "extract"]);

/**
 * Loads GET /api/runs/<id>/actions/<actionId> for every action as soon as it succeeds (and
 * again if it re-runs after Resume), the same pattern the dashboard uses for discover/extract.
 */
export function useActionResults(runId: string, actions: ActionState[] | undefined): Record<string, ResultSlot> {
  const [slots, setSlots] = useState<Record<string, ResultSlot>>({});
  const loaded = useRef(new Map<string, string>()); // actionId → finishedAt we fetched for

  const load = useCallback(
    (id: string, key: string) => {
      loaded.current.set(id, key);
      setSlots((s) => ({ ...s, [id]: { status: "loading", result: s[id]?.result } }));
      fetch(`/api/runs/${encodeURIComponent(runId)}/actions/${encodeURIComponent(id)}`)
        .then(async (r) => {
          if (!r.ok) {
            const body = await r.json().catch(() => ({}));
            throw new Error(body?.error ?? `HTTP ${r.status}`);
          }
          return r.json() as Promise<ActionResultResponse>;
        })
        .then((result) => setSlots((s) => ({ ...s, [id]: { status: "ready", result } })))
        .catch((err: unknown) => {
          loaded.current.delete(id); // allow a retry on the next status change
          setSlots((s) => ({ ...s, [id]: { status: "error", error: `Could not load the ${id} results: ${err instanceof Error ? err.message : String(err)}` } }));
        });
    },
    [runId]
  );

  useEffect(() => {
    loaded.current = new Map();
    setSlots({});
  }, [runId]);

  useEffect(() => {
    for (const a of actions ?? []) {
      if (SKIP.has(a.id) || a.status !== "succeeded") continue;
      const key = a.finishedAt ?? "done";
      if (loaded.current.get(a.id) !== key) load(a.id, key);
    }
  }, [actions, load]);

  return slots;
}
