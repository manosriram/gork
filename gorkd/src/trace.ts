// Timing for one turn, behind GORK_TRACE=1: marks relative to the request, logged as one JSON line when the turn ends.
// The bench (bench/run.ts) reads these lines; nothing else depends on them.

export type Mark = (name: string, extra?: Record<string, unknown>) => void;
export type Trace = { mark: Mark; ms: () => number; end: (extra?: Record<string, unknown>) => void };

const on = () => process.env.GORK_TRACE === "1";
const noop: Trace = { mark: () => {}, ms: () => 0, end: () => {} };

export function startTrace(label: Record<string, unknown>, t0 = performance.now()): Trace {
  if (!on()) return noop;
  const marks: Record<string, unknown>[] = [];
  const ms = () => Math.round(performance.now() - t0);
  return {
    ms,
    mark: (name, extra) => marks.push({ at: ms(), name, ...extra }),
    end: (extra) => console.log("GORK_TRACE " + JSON.stringify({ ...label, ...extra, total: ms(), marks })),
  };
}

/** Rough token count (~4 characters a token) for prompt-size logging. */
export const tokens = (chars: number) => Math.round(chars / 4);
