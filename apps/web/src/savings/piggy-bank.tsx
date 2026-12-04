import { cn } from "@workspace/ui/lib/utils";

import { petalLength, petalPath } from "@/flower/petal";

const hide = `oklch(calc(var(--flower-petal-lightness) + 0.13) calc(var(--flower-petal-chroma) * 0.7) 352)`;

const shadowHide = `oklch(calc(var(--flower-petal-lightness) - 0.02) calc(var(--flower-petal-chroma) * 0.8) 352)`;

const ink = "var(--flower-ink)";

const blush = "var(--flower-blush)";

const petalCount = 5;

const bloomRadius = 13;

const bloomPetal = petalPath("round", petalLength * 0.42);

const bloomAngles = Array.from(
  { length: petalCount },
  (_, index) => (360 / petalCount) * index,
);

function Bloom() {
  return (
    <g transform="translate(64 35) rotate(-10)">
      <g transform={`scale(${(bloomRadius / petalLength).toFixed(3)})`}>
        {bloomAngles.map((angle) => (
          <path
            key={angle}
            d={bloomPetal}
            className="fill-primary"
            transform={`rotate(${angle})`}
          />
        ))}
      </g>
      <circle r={3} fill="var(--flower-shine)" />
    </g>
  );
}

export function PiggyBank({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 108"
      aria-hidden="true"
      className={cn("overflow-visible", className)}
    >
      <rect x={30} y={78} width={12} height={22} rx={6} fill={shadowHide} />
      <rect x={70} y={78} width={12} height={22} rx={6} fill={shadowHide} />
      <path
        d="M18 62C12 62 10 56 13 53"
        fill="none"
        stroke={shadowHide}
        strokeWidth={3}
        strokeLinecap="round"
      />
      <path
        d="M82 44L88 27L97 47Z"
        fill={shadowHide}
        stroke={shadowHide}
        strokeWidth={5}
        strokeLinejoin="round"
      />
      <ellipse cx={58} cy={65} rx={42} ry={31} fill={hide} />
      <rect x={36} y={80} width={12} height={22} rx={6} fill={hide} />
      <rect x={76} y={80} width={12} height={22} rx={6} fill={hide} />
      <rect x={30} y={40} width={20} height={5} rx={2.5} fill={shadowHide} />
      <ellipse cx={102} cy={67} rx={8} ry={10} fill={shadowHide} />
      <circle cx={100} cy={64} r={1.8} fill={ink} />
      <circle cx={100} cy={70} r={1.8} fill={ink} />
      <path
        d="M80 59Q84 54 88 59"
        fill="none"
        stroke={ink}
        strokeWidth={2.8}
        strokeLinecap="round"
      />
      <ellipse cx={86} cy={71} rx={5} ry={3} fill={blush} opacity={0.6} />
      <Bloom />
    </svg>
  );
}
