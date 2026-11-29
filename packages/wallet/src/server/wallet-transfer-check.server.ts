import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  AccountAddress,
  Amount,
  type AddressRecipient,
  type AssessmentStep,
  AssetUnsupported,
  type CheckedRecipient,
  type DestinationAddress,
  ExternalRecipient,
  InsufficientBalance,
  InvalidAddress,
  LinkRecipient,
  NotOpened,
  PaymentLinkAssessment,
  type PaymentLinkAssessmentStep,
  type PaymentLinkFunding,
  PhoneNotSupported,
  type Profile,
  type Receipt,
  RecipientCheck,
  type Recipient,
  type RecipientStep,
  type ResolvedRecipient,
  SenderBusy,
  TransferAssessment,
  UnclaimedFundsLimitReached,
  UnknownRecipient,
  type UsernameRecipient,
  sameAsset,
  needsTrustline,
} from "../contract";
import { claimableQuota } from "../policy";
import { Chain, type ChainUnreachable, MemoRule } from "./Chain.server";
import { type QuotaCheck, claimableQuotaFlow } from "./claimable-quota.server";
import {
  Directory,
  type StoreFailure,
  type WalletRow,
} from "./Directory.server";
import type { Holdings } from "./holdings.server";
import { memoRefusal } from "./memo-refusal.server";
import { type Authorized, Transfers, pending } from "./Transfers.server";
import {
  type DeliveryRoute,
  type TransferTerms,
  deliveryFlow,
  isDeliveryRoute,
  paymentLinkAssetRefusal,
} from "./wallet-delivery.server";

export class Examined extends Data.TaggedClass("Examined")<{
  readonly recipient: ResolvedRecipient;
  readonly requirement: MemoRule;
  readonly delivery: DeliveryRoute;
}> {}

export interface TransferEffects {
  readonly settle: (
    held: Authorized,
  ) => Effect.Effect<Receipt, StoreFailure | ChainUnreachable>;
  readonly recover: (sender: WalletRow) => Effect.Effect<void, StoreFailure>;
  readonly quota: QuotaCheck;
}

export const transferCheckFlow = Effect.gen(function* () {
  const chain = yield* Chain;
  const directory = yield* Directory;
  const transfers = yield* Transfers;
  const { route } = yield* deliveryFlow;
  const { quotaReached } = yield* claimableQuotaFlow;
  const checkLinkAsset = yield* paymentLinkAssetRefusal;

  const observing: TransferEffects = {
    settle: (held) => Effect.succeed(pending(held)),
    recover: () => Effect.void,
    quota: quotaReached,
  };

  const malformed = (
    terms: TransferTerms,
  ): Option.Option<InvalidAddress | AssetUnsupported | PhoneNotSupported> => {
    if (!chain.validAddress(terms.from))
      return Option.some(new InvalidAddress({ address: terms.from }));

    if (!chain.validAsset(terms.asset))
      return Option.some(new AssetUnsupported({ reason: "issuer_missing" }));

    const invalidRecipient = Match.valueTags(terms.to, {
      Address: ({ value }) =>
        chain.validAddress(value)
          ? Option.none<DestinationAddress>()
          : Option.some(value),
      PaymentLink: ({ value }) =>
        chain.validAddress(value) && value !== terms.from
          ? Option.none<DestinationAddress>()
          : Option.some(value),
      Username: () => Option.none<DestinationAddress>(),
      Phone: () => Option.none<DestinationAddress>(),
    });

    if (Option.isSome(invalidRecipient))
      return Option.some(
        new InvalidAddress({ address: invalidRecipient.value }),
      );

    return Match.valueTags(terms.to, {
      Phone: () => Option.some(new PhoneNotSupported()),
      Username: () => Option.none(),
      Address: () => Option.none(),
      PaymentLink: () => Option.none(),
    });
  };

  const memoRequirement = Effect.fn("Wallet.memoRequirement")(function* (
    recipient: ResolvedRecipient,
  ) {
    return recipient instanceof ExternalRecipient
      ? yield* chain.memoRule(recipient.address)
      : MemoRule.MemoForbidden();
  });

  const memoDemand = (rule: MemoRule) => {
    const required = MemoRule.$is("MemoRequired")(rule)
      ? Option.some(rule)
      : Option.none();

    return {
      memoRequired: Option.isSome(required),
      exchange: Option.map(required, ({ exchange }) => exchange),
    };
  };

  const resolveContact = (
    to: typeof UsernameRecipient.Type | typeof AddressRecipient.Type,
  ) =>
    Match.valueTags(to, {
      Username: ({ value }) =>
        directory
          .byUsername(value)
          .pipe(
            Effect.map((found): Profile | UnknownRecipient =>
              Option.isSome(found)
                ? found.value
                : new UnknownRecipient({ username: value }),
            ),
          ),
      Address: ({ value }) =>
        Schema.is(AccountAddress)(value)
          ? directory
              .byAddress(value)
              .pipe(
                Effect.flatMap(
                  (
                    found,
                  ): Effect.Effect<Profile | ExternalRecipient, StoreFailure> =>
                    Option.isSome(found) && found.value.status === "active"
                      ? directory.profile(found.value)
                      : Effect.succeed(
                          new ExternalRecipient({ address: value }),
                        ),
                ),
              )
          : Effect.succeed<Profile | ExternalRecipient>(
              new ExternalRecipient({ address: value }),
            ),
    });

  const resolveRecipient = (to: Recipient) =>
    Match.valueTags(to, {
      Username: resolveContact,
      Address: resolveContact,
      PaymentLink: ({ value }) =>
        Effect.succeed<ResolvedRecipient>(
          new LinkRecipient({ kind: "paymentLink", address: value }),
        ),
      Phone: () => Effect.die("Phone was rejected before recipient resolution"),
    });

  const activeSender = Effect.fn("Wallet.activeSender")(function* (
    from: AccountAddress,
    effects: TransferEffects,
  ) {
    const sender = yield* directory.byAddress(from);

    if (Option.isNone(sender) || sender.value.status !== "active")
      return new NotOpened();

    const held = yield* transfers.latestFrom(from);

    if (Option.isSome(held) && Predicate.isTagged(held.value, "Authorized")) {
      const receipt = yield* effects.settle(held.value);

      if (Predicate.isTagged(receipt, "Pending"))
        return new SenderBusy({ inFlight: receipt });
    }

    return sender.value;
  });

  const senderHoldings = Effect.fn("Wallet.senderHoldings")(function* (
    sender: WalletRow,
    terms: Pick<TransferTerms, "from" | "asset">,
    effects: TransferEffects,
  ) {
    const state = yield* chain.holdings(terms.from, [terms.asset]);

    if (Option.isNone(state)) yield* effects.recover(sender);

    return state;
  });

  const spendable = (
    terms: Pick<TransferTerms, "asset" | "amount">,
    holdings: Holdings,
  ) => {
    const balance = needsTrustline(terms.asset)
      ? (holdings.lines.find(
          (line) => sameAsset(line.asset, terms.asset) && line.authorized,
        )?.spendable ?? Schema.decodeSync(Amount)("0"))
      : holdings.native;

    return balance < terms.amount
      ? Option.some(new InsufficientBalance({ available: balance }))
      : Option.none<InsufficientBalance>();
  };

  const examine = Effect.fn("Wallet.examineTransfer")(function* (
    terms: TransferTerms,
    effects: TransferEffects,
  ) {
    const sender = yield* activeSender(terms.from, effects);

    if (sender instanceof NotOpened || sender instanceof SenderBusy)
      return sender;

    const recipient = yield* resolveRecipient(terms.to);

    if (Predicate.isTagged(recipient, "UnknownRecipient")) return recipient;

    const requirement = yield* memoRequirement(recipient);
    const refusal = memoRefusal(terms, recipient, requirement);

    if (Option.isSome(refusal)) return refusal.value;

    const state = yield* senderHoldings(sender, terms, effects);

    if (Option.isNone(state)) return new NotOpened();

    if (recipient instanceof LinkRecipient) {
      const linkRefusal = yield* checkLinkAsset(terms, state.value);

      if (Option.isSome(linkRefusal)) return linkRefusal.value;
    }

    const shortfall = spendable(terms, state.value);

    if (Option.isSome(shortfall)) return shortfall.value;

    const delivery = yield* route(terms, recipient, effects.quota, state.value);

    if (!isDeliveryRoute(delivery)) return delivery;

    return new Examined({
      recipient,
      requirement,
      delivery,
    });
  });

  const assess = Effect.fn("Wallet.assessTransfer")(function* (
    terms: TransferTerms,
  ): Effect.fn.Return<AssessmentStep, StoreFailure | ChainUnreachable> {
    const refusal = malformed(terms);

    if (Option.isSome(refusal)) return refusal.value;

    const examined = yield* examine(terms, observing);

    return examined instanceof Examined
      ? new TransferAssessment({
          recipient: examined.recipient,
          ...memoDemand(examined.requirement),
        })
      : examined;
  });

  const assessPaymentLink = Effect.fn("Wallet.assessPaymentLink")(function* (
    from: AccountAddress,
    funding: PaymentLinkFunding,
  ): Effect.fn.Return<
    PaymentLinkAssessmentStep,
    StoreFailure | ChainUnreachable
  > {
    const terms = { from, asset: funding.asset, amount: funding.amount };

    if (!chain.validAddress(from)) return new InvalidAddress({ address: from });

    if (!chain.validAsset(terms.asset))
      return new AssetUnsupported({ reason: "issuer_missing" });

    const sender = yield* activeSender(from, observing);

    if (sender instanceof NotOpened || sender instanceof SenderBusy)
      return sender;

    const state = yield* senderHoldings(sender, terms, observing);

    if (Option.isNone(state)) return new NotOpened();

    const linkRefusal = yield* checkLinkAsset(terms, state.value);

    if (Option.isSome(linkRefusal)) return linkRefusal.value;

    const shortfall = spendable(terms, state.value);

    if (Option.isSome(shortfall)) return shortfall.value;

    if (yield* observing.quota(from, "paymentLink"))
      return new UnclaimedFundsLimitReached({
        limit: claimableQuota.paymentLink,
      });

    return new PaymentLinkAssessment();
  });

  const checkRecipient = Effect.fn("Wallet.checkRecipient")(function* (
    to: CheckedRecipient,
  ): Effect.fn.Return<RecipientStep, StoreFailure | ChainUnreachable> {
    if (Predicate.isTagged(to, "Phone")) return new PhoneNotSupported();

    if (Predicate.isTagged(to, "Address") && !chain.validAddress(to.value))
      return new InvalidAddress({ address: to.value });

    const recipient = yield* resolveContact(to);

    if (Predicate.isTagged(recipient, "UnknownRecipient")) return recipient;

    const requirement = yield* memoRequirement(recipient);

    return new RecipientCheck({ recipient, ...memoDemand(requirement) });
  });

  return {
    malformed,
    memoRequirement,
    examine,
    assess,
    assessPaymentLink,
    checkRecipient,
  };
});
