import { cn } from "@workspace/ui/lib/utils";

import { OrchidBloom } from "@/components/orchid-bloom";

const paperTone = (lightness: number, chroma: number) =>
  `oklch(calc(var(--flower-petal-lightness) + ${lightness}) calc(var(--flower-petal-chroma) * ${chroma}) 300)`;

const paper = paperTone(0.17, 0.4);

const fold = paperTone(0.11, 0.55);

const lining = paperTone(-0.06, 0.75);

const outline = paperTone(-0.22, 0.85);

const ink = "var(--flower-ink)";

const blush = "var(--flower-blush)";

export function BloomEnvelope({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 120"
      aria-hidden="true"
      className={cn("overflow-visible", className)}
    >
      <ellipse
        cx={60}
        cy={113}
        rx={42}
        ry={4}
        fill="var(--shadow-color-floating)"
      />
      <g transform="rotate(-4 60 80)">
        <path
          d="M14 61L54 33Q60 29 66 33L106 61V92H14Z"
          fill={lining}
          stroke={outline}
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
        <svg x={24} y={-6} width={72} height={86} viewBox="0 0 72 86">
          <OrchidBloom motion="rest" />
        </svg>
        <path
          d="M14 61L52 85Q60 90 68 85L106 61V99Q106 108 97 108H23Q14 108 14 99Z"
          fill={paper}
          stroke={outline}
          strokeWidth={2.2}
          strokeLinejoin="round"
        />
        <path
          d="M17 105L42 79M103 105L78 79"
          fill="none"
          stroke={fold}
          strokeWidth={2.2}
          strokeLinecap="round"
        />
        <g fill="none" stroke={ink} strokeWidth={2.4} strokeLinecap="round">
          <path d="M44 95Q48 90 52 95" />
          <path d="M68 95Q72 90 76 95" />
          <path d="M57 98Q60 101 63 98" />
        </g>
        <g fill={blush} opacity={0.6}>
          <ellipse cx={39} cy={100} rx={5} ry={3} />
          <ellipse cx={81} cy={100} rx={5} ry={3} />
        </g>
      </g>
    </svg>
  );
}
