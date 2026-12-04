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

const stemShade = `color-mix(in oklch, ${stem}, black 30%)`;

const petalLight = "color-mix(in oklch, var(--primary), white 45%)";

const bloomCenter = "color-mix(in oklch, var(--flower-blush), white 20%)";

const petalCount = 5;

const bloomPetal = petalPath("round", petalLength * 0.42);

const bloomRadius = 13;

const petalAngles = Array.from(
  { length: petalCount },
  (_, index) => (360 / petalCount) * index,
);

function Petals({
  scale,
  fill,
  outlined,
}: {
  scale: number;
  fill: string;
  outlined: boolean;
}) {
  return (
    <g transform={`scale(${((bloomRadius * scale) / petalLength).toFixed(3)})`}>
      {petalAngles.map((angle) => (
        <path
          key={angle}
          d={bloomPetal}
          fill={fill}
          stroke={outlined ? "var(--primary-pressed)" : "none"}
          strokeWidth={4}
          strokeLinejoin="round"
          transform={`rotate(${angle})`}
        />
      ))}
    </g>
  );
}

function Leaf({ d, vein }: { d: string; vein: string }) {
  return (
    <>
      <path d={d} fill={stem} />
      <path
        d={vein}
        fill="none"
        stroke={stemShade}
        strokeWidth={0.9}
        strokeLinecap="round"
      />
    </>
  );
}

function Sprout() {
  return (
    <g>
      <ellipse
        cx={15}
        cy={112}
        rx={9}
        ry={2.2}
        fill="var(--shadow-color-floating)"
      />
      <path
        d="M15 112C15 104 13 96 13 86"
        fill="none"
        stroke={stem}
        strokeWidth={2.4}
        strokeLinecap="round"
      />
      <Leaf
        d="M14 104C9 105 4 102 2 98C7 96 12 98 14 104Z"
        vein="M13 103C9 101 6 100 4 99"
      />
      <Leaf
        d="M13 97C17 95 21 91 22 87C17 87 13 91 13 97Z"
        vein="M13.5 96C16 93 18 91 20.5 88.5"
      />
      <g transform="translate(14 77) rotate(-8)">
        <Petals scale={1} fill="var(--primary)" outlined />
        <Petals scale={0.55} fill={petalLight} outlined={false} />
        <circle
          r={4.2}
          fill={bloomCenter}
          stroke="var(--primary-pressed)"
          strokeWidth={0.9}
        />
        <circle cx={-1.1} cy={-1.2} r={1.1} fill={shine} />
      </g>
    </g>
  );
}

function Ear({ side }: { side: 1 | -1 }) {
  return (
    <g transform={side === 1 ? undefined : "translate(120 0) scale(-1 1)"}>
      <path
        d="M28 40C22 31 23 23 27 20C33 20 39 24 42 30Z"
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

function CoinSlot() {
  return (
    <g fill="none" strokeLinecap="round">
      <path d="M51 31.6Q60 29.4 69 31.6" stroke={outline} strokeWidth={4} />
      <path
        d="M51.6 31.1Q60 28.8 68.4 31.1"
        stroke={ink}
        strokeWidth={1.8}
        opacity={0.5}
      />
      <path
        d="M51.4 34.1Q60 31.8 68.6 34.1"
        stroke={shine}
        strokeWidth={0.9}
        opacity={0.85}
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
      <ellipse
        cx={60}
        cy={112}
        rx={34}
        ry={4}
        fill="var(--shadow-color-floating)"
      />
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
      <ellipse cx={60} cy={66} rx={44} ry={42} fill={hide} />
      <ellipse cx={57} cy={62} rx={38} ry={37} fill={belly} />
      <ellipse
        cx={60}
        cy={66}
        rx={44}
        ry={42}
        fill="none"
        stroke={outline}
        strokeWidth={2.2}
      />
      <ellipse
        cx={42}
        cy={38}
        rx={9}
        ry={5}
        fill={shine}
        opacity={0.45}
        transform="rotate(-25 42 38)"
      />
      <CoinSlot />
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
      <Sprout />
    </svg>
  );
}
