import { cn } from "@workspace/ui/lib/utils";

import { petalLength, petalPath } from "@/flower/petal";

const hideTone = (lightness: number, chroma: number) =>
  `oklch(calc(var(--flower-petal-lightness) + ${lightness}) calc(var(--flower-petal-chroma) * ${chroma}) 352)`;

const hide = hideTone(0.13, 0.7);

const snoutFace = hideTone(0.06, 0.85);

const shade = hideTone(-0.02, 0.8);

const deepShade = hideTone(-0.1, 0.9);

const ink = "var(--flower-ink)";

const blush = "var(--flower-blush)";

const stem = "color-mix(in oklch, var(--positive), var(--background) 25%)";

const petalCount = 5;

const bloomPetal = petalPath("round", petalLength * 0.55);

const bloomScale = (10.5 / petalLength).toFixed(3);

const petalAngles = Array.from(
  { length: petalCount },
  (_, index) => (360 / petalCount) * index,
);

const isBehind = (angle: number) => angle > 90 && angle < 270;

const bloomPetals = [
  ...petalAngles.filter(isBehind),
  ...petalAngles.filter((angle) => !isBehind(angle)),
].map((angle) => ({ angle, behind: isBehind(angle) }));

function Bloom() {
  return (
    <g transform="translate(90 19) rotate(-12) scale(1 0.62)">
      <g transform={`scale(${bloomScale})`}>
        {bloomPetals.map(({ angle, behind }) => (
          <path
            key={angle}
            d={bloomPetal}
            className={behind ? "fill-primary-pressed" : "fill-primary"}
            transform={`rotate(${angle})`}
          />
        ))}
      </g>
      <circle r={3.2} fill="var(--flower-shine)" />
    </g>
  );
}

function Ear({ near }: { near: boolean }) {
  return near ? (
    <>
      <path
        d="M72 47C70 38 72 30 76 25C82 29 87 36 87 44Z"
        fill={hide}
        stroke={hide}
        strokeWidth={3}
        strokeLinejoin="round"
      />
      <path
        d="M75.5 42C74.5 36 75.5 32 77.5 29C80.5 32 83 36 83.5 41Z"
        fill={shade}
      />
    </>
  ) : (
    <path
      d="M93 43C95 35 99 29 106 27C107 34 105 41 101 47Z"
      fill={shade}
      stroke={shade}
      strokeWidth={3}
      strokeLinejoin="round"
    />
  );
}

function Eye({ d, width }: { d: string; width: number }) {
  return (
    <path
      d={d}
      fill="none"
      stroke={ink}
      strokeWidth={width}
      strokeLinecap="round"
    />
  );
}

export function PiggyBank({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 108"
      aria-hidden="true"
      className={cn("overflow-visible", className)}
    >
      <rect x={27} y={78} width={11} height={20} rx={5.5} fill={shade} />
      <rect x={72} y={80} width={11} height={19} rx={5.5} fill={shade} />
      <path
        d="M17 60C11 60 9 54 13 52C17 50 19 56 14 58C11 59 8 57 8 54"
        fill="none"
        stroke={shade}
        strokeWidth={2.6}
        strokeLinecap="round"
      />
      <Ear near={false} />
      <ellipse cx={54} cy={67} rx={40} ry={29} fill={hide} />
      <circle cx={86} cy={60} r={21} fill={hide} />
      <path
        d="M20 76C30 92 70 98 92 80C82 90 44 94 20 76Z"
        fill={shade}
        opacity={0.2}
      />
      <rect x={37} y={82} width={12} height={20} rx={6} fill={hide} />
      <rect x={80} y={81} width={12} height={20} rx={6} fill={hide} />
      <path
        d="M38 41Q48 37 59 39"
        fill="none"
        stroke={deepShade}
        strokeWidth={4}
        strokeLinecap="round"
      />
      <path
        d="M89 41C89 34 91 28 90 22"
        fill="none"
        stroke={stem}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
      <path d="M90 32C94 28 98 29 99 30C96 33 93 33 90 32Z" fill={stem} />
      <Ear near />
      <Bloom />
      <ellipse cx={95} cy={68} rx={9.5} ry={7.5} fill={shade} />
      <ellipse cx={97} cy={67} rx={8.5} ry={6.8} fill={snoutFace} />
      <ellipse cx={94.3} cy={67} rx={1.4} ry={2.1} fill={ink} />
      <ellipse cx={99.7} cy={67} rx={1.4} ry={2.1} fill={ink} />
      <Eye d="M81 56Q84 52.5 87 56" width={2.6} />
      <Eye d="M99 55Q101.2 52.5 103.4 55" width={2.3} />
      <ellipse cx={82} cy={65} rx={4.5} ry={2.8} fill={blush} opacity={0.6} />
      <ellipse cx={106} cy={63} rx={2.4} ry={2.2} fill={blush} opacity={0.6} />
    </svg>
  );
}
