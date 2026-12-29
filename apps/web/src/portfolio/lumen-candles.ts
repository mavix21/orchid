import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const price = Schema.Finite.check(Schema.isGreaterThan(0));

const candles = Schema.Array(
  Schema.Tuple([Schema.Int, price, price, price, price, Schema.Finite]),
);

const hour = 3600;

export const hourlyCloses = (body: string, now: number) => {
  const current = Math.floor(now / (hour * 1000)) * hour;
  const decoded = Schema.decodeOption(Schema.fromJsonString(candles))(body);

  if (Option.isNone(decoded)) return [];

  const closed = decoded.value
    .filter(([time]) => time < current && time >= current - 169 * hour)
    .sort(([a], [b]) => a - b);

  if (
    !closed.every(
      ([time], index) => time === current - (closed.length - index) * hour,
    )
  )
    return [];

  return closed.map(([, , , , close]) => close);
};
