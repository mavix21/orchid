import {
  type AccountAddress,
  Holding,
  InvalidAddress,
  NeedsReopening,
  NoWallet,
  Overview,
  RequestActivityStep,
  UnsupportedDevice,
  WalletUnavailable,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import { paymentRequestPort } from "@/requests/payment-requests.functions";

import { walletClient } from "./index";
import { paymentRequestEffects } from "./payment-requests";
import { port } from "./port.functions";

export const PrefetchedOverview = Schema.Union([Overview, WalletUnavailable]);

export const PrefetchedActivity = Schema.Union([
  RequestActivityStep,
  WalletUnavailable,
]);

export const ShownOverview = Schema.Union([
  Holding,
  NeedsReopening,
  InvalidAddress,
  UnsupportedDevice,
  WalletUnavailable,
]);

export const ShownActivity = Schema.Union([
  RequestActivityStep,
  NoWallet,
  UnsupportedDevice,
  WalletUnavailable,
]);

export const isOverview = Schema.is(Overview);

export const isActivity = Schema.is(RequestActivityStep);

export const prefetchOverview = (address: AccountAddress) =>
  port.overview(address).pipe(Effect.result, Effect.map(Result.merge));

export const prefetchActivity = (address: AccountAddress) =>
  paymentRequestPort
    .activity(address)
    .pipe(Effect.result, Effect.map(Result.merge));

export const overviewOnDevice = (
  prefetched: Option.Option<{
    readonly address: AccountAddress;
    readonly overview: typeof PrefetchedOverview.Type;
  }>,
) =>
  Option.match(prefetched, {
    onNone: () => walletClient.overview(),
    onSome: ({ address, overview }) =>
      isOverview(overview)
        ? walletClient.adoptOverview(address, overview)
        : walletClient.overview(),
  });

export const activityOnDevice = (
  prefetched: Option.Option<{
    readonly address: AccountAddress;
    readonly activity: typeof PrefetchedActivity.Type;
  }>,
  movedLedger?: number,
) =>
  Effect.runPromise(
    Option.match(prefetched, {
      onNone: () => paymentRequestEffects.activity(undefined, movedLedger),
      onSome: ({ address, activity }) =>
        isActivity(activity)
          ? paymentRequestEffects.adoptActivity(address, activity)
          : paymentRequestEffects.activity(),
    }),
  );
