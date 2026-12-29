import { useState, useEffect } from "react";
import { Button } from "@workspace/ui/components/button";
import { Skeleton } from "@workspace/ui/components/skeleton";

import { m } from "@/paraglide/messages";
import { lumenHistory } from "./lumen-history.functions";

const ranges = [24, 168];

export function LumenHistory() {
  const [prices, setPrices] = useState<ReadonlyArray<number>>();
  const [hours, setHours] = useState(24);

  useEffect(() => {
    const controller = new AbortController();

    void lumenHistory({ signal: controller.signal })
      .catch(() => [])
      .then((values) => {
        if (!controller.signal.aborted) setPrices(values);
      });

    return () => controller.abort();
  }, []);

  return (
    <section className="flex h-64 flex-col gap-3 rounded-4xl bg-card p-4.5">
      <div className="flex items-center justify-between">
        <h2 className="text-label min-[360px]:text-label-lg">
          {m.asset_price()}
        </h2>
        <div className="flex gap-1">
          {ranges.map((range) => (
            <Button
              key={range}
              size="sm"
              variant={range === hours ? "secondary" : "ghost"}
              aria-pressed={range === hours}
              onClick={() => setHours(range)}
            >
              {range === 24 ? m.asset_day() : m.asset_week()}
            </Button>
          ))}
        </div>
      </div>
      {prices === undefined ? (
        <Skeleton className="flex-1" />
      ) : prices.length <= hours ? (
        <p role="status" className="my-auto text-body text-muted-foreground">
          {m.asset_price_unavailable()}
        </p>
      ) : (
        <Chart prices={prices.slice(-hours - 1)} />
      )}
    </section>
  );
}

const label = (value: number) => `$${value.toFixed(5)}`;

function Chart({ prices }: { prices: ReadonlyArray<number> }) {
  const first = prices[0];
  const last = prices.at(-1);

  if (first === undefined || last === undefined) return null;

  const min = Math.min(...prices);
  const spread = Math.max(...prices) - min;
  const change = (last / first - 1) * 100;

  const points = prices.map((price, index) => {
    const x = (index * 320) / (prices.length - 1);
    const y = spread === 0 ? 50 : 94 - ((price - min) * 88) / spread;

    return `${x},${y}`;
  });

  return (
    <>
      <div className="flex items-baseline gap-2 tabular-nums">
        <p className="font-display text-h2">{label(last)}</p>
        <span
          className={
            change < 0
              ? "text-label text-destructive"
              : "text-label text-positive"
          }
        >
          {change > 0 ? "+" : ""}
          {change.toFixed(2)}%
        </span>
      </div>
      <svg
        role="img"
        aria-label={m.asset_chart({ start: label(first), end: label(last) })}
        viewBox="0 0 320 100"
        preserveAspectRatio="none"
        className="min-h-0 w-full flex-1 overflow-visible"
      >
        <defs>
          <linearGradient id="lumen-fill" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="var(--primary)" stopOpacity="0.24" />
            <stop offset="1" stopColor="var(--primary)" stopOpacity="0" />
          </linearGradient>
        </defs>
        <polygon
          points={`0,100 ${points.join(" ")} 320,100`}
          fill="url(#lumen-fill)"
        />
        <polyline
          points={points.join(" ")}
          className="fill-none stroke-primary"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <p className="text-caption text-muted-foreground">{m.asset_hourly()}</p>
    </>
  );
}
