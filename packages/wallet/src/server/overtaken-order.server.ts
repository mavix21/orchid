import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  type AssetAuthorized,
  type AssetConcluded,
  type AssetOrders,
  type StoredOrder,
  StoredOrderJson,
} from "./AssetOrders.server";

const orderJson = Schema.encodeSync(StoredOrderJson);

export const sameStoredOrder = (left: StoredOrder, right: StoredOrder) =>
  orderJson(left) === orderJson(right);

export const orSignedMeanwhile = <Step, Receipt extends Step, E, R>(
  orders: AssetOrders["Service"],
  order: StoredOrder,
  step: Step,
  receipts: {
    readonly is: (step: Step) => boolean;
    readonly authorized: (
      stored: AssetAuthorized,
    ) => Effect.Effect<Receipt, E, R>;
    readonly concluded: (
      receipt: AssetConcluded["receipt"],
    ) => Effect.Effect<Receipt, E, R>;
  },
) =>
  Effect.gen(function* () {
    if (receipts.is(step)) return step;

    const found = yield* orders.find(order.id);

    if (
      Option.isNone(found) ||
      !sameStoredOrder(found.value.order, order) ||
      Predicate.isTagged(found.value, "AssetProposed")
    )
      return step;

    return yield* Match.valueTags(found.value, {
      AssetAuthorized: receipts.authorized,
      AssetConcluded: ({ receipt }) => receipts.concluded(receipt),
    });
  });
