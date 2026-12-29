import { m } from "@/paraglide/messages";

const petals = [0, 72, 144, 216, 288];

type PetalStyle = React.CSSProperties & {
  "--angle": string;
  "--fold-at": string;
};

export function PricePetals({
  lastsMillis,
  lapsed,
}: {
  lastsMillis: number;
  lapsed: boolean;
}) {
  return (
    <div className="flex items-center gap-2.5 text-body text-muted-foreground">
      <svg viewBox="0 0 40 40" aria-hidden="true" className="size-7 shrink-0">
        {petals.map((angle, order) => {
          const style: PetalStyle = {
            "--angle": `${angle}deg`,
            "--fold-at": `${(lastsMillis * (order + 1)) / petals.length}ms`,
          };

          return (
            <path
              key={angle}
              d="M20 19C14 15 14 5 20 3C26 5 26 15 20 19Z"
              style={style}
              data-lapsed={lapsed ? "" : undefined}
              className="price-petal fill-primary"
            />
          );
        })}
        <circle cx={20} cy={20} r={3} className="fill-primary-pressed" />
      </svg>
      <p role="status">
        {lapsed ? m.exchange_price_lapsed() : m.exchange_price_held()}
      </p>
    </div>
  );
}
