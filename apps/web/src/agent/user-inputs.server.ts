import type { DestinationAddress } from "@workspace/wallet";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

export interface TypedMemo {
  readonly destination: DestinationAddress;
  readonly value: string;
}

const sameMemo = (left: TypedMemo, right: TypedMemo) =>
  left.destination === right.destination && left.value === right.value;

export const withoutSpent = (
  typed: ReadonlyArray<TypedMemo>,
  spent: ReadonlyArray<TypedMemo>,
) => {
  const left = [...typed];

  for (const memo of spent) {
    const index = left.findIndex((candidate) => sameMemo(candidate, memo));

    if (index !== -1) left.splice(index, 1);
  }

  return left;
};

export class UserInputs extends Context.Service<
  UserInputs,
  {
    takeMemo(memo: TypedMemo): Effect.Effect<boolean>;
    returnMemo(memo: TypedMemo): Effect.Effect<void>;
  }
>()("@web/agent/UserInputs") {}

export const userInputsLayer = (typed: ReadonlyArray<TypedMemo>) =>
  Layer.effect(
    UserInputs,
    Effect.map(Ref.make(typed), (left) =>
      UserInputs.of({
        takeMemo: (memo) =>
          Ref.modify(left, (current) => {
            const remaining = withoutSpent(current, [memo]);

            return [remaining.length < current.length, remaining];
          }),
        returnMemo: (memo) => Ref.update(left, (current) => [...current, memo]),
      }),
    ),
  );
