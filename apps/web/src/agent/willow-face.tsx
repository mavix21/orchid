import { willowBody, willowDefinition, willowInk } from "./willow-definition";

const restingView = "matrix(0.9918 0.0277 -0.0282 1.0114 2.89 -3.27)";

const restingFace = "matrix(0.9346 -0.0843 0 0.9715 3.27 5.61)";

const eyeWidth = 6.38;

const eyeHeight = 17.54;

const eyeTop = 54.73;

const eyeLefts = [39.22, 55.22];

export function WillowFace({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={className}>
      <g transform={restingView}>
        <g transform={restingFace}>
          <path d={willowDefinition.body.path} fill={willowBody} />
          {eyeLefts.map((left) => (
            <rect
              key={left}
              x={left}
              y={eyeTop}
              width={eyeWidth}
              height={eyeHeight}
              rx={eyeWidth / 2}
              fill={willowInk}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}
