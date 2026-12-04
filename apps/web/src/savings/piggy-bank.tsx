import { cn } from "@workspace/ui/lib/utils";

import { petalLength, petalPath } from "@/flower/petal";

const hideTone = (lightness: number, chroma: number) =>
  `oklch(calc(var(--flower-petal-lightness) + ${lightness}) calc(var(--flower-petal-chroma) * ${chroma}) 352)`;

const hide = hideTone(0.13, 0.7);

const belly = hideTone(0.21, 0.35);

const snoutFace = hideTone(0.05, 0.9);

const shade = hideTone(-0.02, 0.8);

const outline = hideTone(-0.2, 0.9);

const ink = "var(--flower-ink)";

const blush = "var(--flower-blush)";

const shine = "var(--flower-shine)";

const stem = "color-mix(in oklch, var(--positive), var(--background) 25%)";

const petalCount = 5;

const bloomPetal = petalPath("round", petalLength * 0.62);

const bloomScale = (8.5 / petalLength).toFixed(3);

const petalAngles = Array.from(
  { length: petalCount },
  (_, index) => (360 / petalCount) * index,
);

function Bloom() {
  return (
    <g transform="translate(47 13) rotate(-14)">
      <g transform={`scale(${bloomScale})`}>
        {petalAngles.map((angle) => (
          <path
            key={angle}
            d={bloomPetal}
            className="fill-primary"
            transform={`rotate(${angle})`}
          />
        ))}
      </g>
      <circle r={3.2} fill={shine} />
    </g>
  );
}

function Ear({ side }: { side: 1 | -1 }) {
  return (
    <g transform={side === 1 ? undefined : "translate(120 0) scale(-1 1)"}>
      <path
        d="M25 38C22 30 23 23 27 20C33 20 39 24 42 30Z"
        fill={shade}
        stroke={outline}
        strokeWidth={2}
        strokeLinejoin="round"
      />
      <path
        d="M27 20C33 20 39 24 42 30C37 29 32 30 29 33C28 28 27 24 27 20Z"
        fill={hide}
        stroke={outline}
        strokeWidth={1.6}
        strokeLinejoin="round"
      />
    </g>
  );
}

function Cheek({ x }: { x: number }) {
  return (
    <ellipse cx={x} cy={66} rx={7.5} ry={4.6} fill={blush} opacity={0.55} />
  );
}

function Eye({ x }: { x: number }) {
  return (
    <path
      d={`M${x - 5} 55Q${x} 50 ${x + 5} 55`}
      fill="none"
      stroke={ink}
      strokeWidth={2.6}
      strokeLinecap="round"
    />
  );
}

export function PiggyBank({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 120"
      aria-hidden="true"
      className={cn("overflow-visible", className)}
    >
      <ellipse cx={60} cy={112} rx={34} ry={4} fill={shade} opacity={0.35} />
      <path
        d="M101 74C108 72 111 78 107 81C104 83 101 79 105 77C108 76 111 79 112 82"
        fill="none"
        stroke={outline}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <rect
        x={38}
        y={96}
        width={14}
        height={15}
        rx={6}
        fill={shade}
        stroke={outline}
        strokeWidth={2}
      />
      <rect
        x={68}
        y={96}
        width={14}
        height={15}
        rx={6}
        fill={shade}
        stroke={outline}
        strokeWidth={2}
      />
      <Ear side={1} />
      <Ear side={-1} />
      <ellipse
        cx={60}
        cy={66}
        rx={44}
        ry={42}
        fill={hide}
        stroke={outline}
        strokeWidth={2.2}
      />
      <ellipse cx={57} cy={62} rx={38} ry={37} fill={belly} />
      <ellipse
        cx={42}
        cy={38}
        rx={9}
        ry={5}
        fill={shine}
        opacity={0.45}
        transform="rotate(-25 42 38)"
      />
      <path
        d="M63 31Q70 29.5 77 31"
        fill="none"
        stroke={outline}
        strokeWidth={3.4}
        strokeLinecap="round"
      />
      <Eye x={39} />
      <Eye x={81} />
      <Cheek x={32} />
      <Cheek x={88} />
      <ellipse
        cx={60}
        cy={62}
        rx={13}
        ry={9}
        fill={snoutFace}
        stroke={outline}
        strokeWidth={1.8}
      />
      <ellipse cx={55.5} cy={62} rx={1.8} ry={3} fill={outline} />
      <ellipse cx={64.5} cy={62} rx={1.8} ry={3} fill={outline} />
      <path
        d="M50 25C49 21 48 18 47 15"
        fill="none"
        stroke={stem}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
      <path d="M49 21C45 17 41 18 40 19C42 22 46 23 49 21Z" fill={stem} />
      <Bloom />
    </svg>
  );
}
