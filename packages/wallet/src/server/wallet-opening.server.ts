import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  AccountAddress,
  AddressBound,
  type Approval,
  HumanCheckRefused,
  type HumanCheckToken,
  InvalidAddress,
  NotSponsored,
  Opened,
  OpeningDraft,
  OpeningPending,
  OpenStep,
  Profile,
  type RateLimited,
  type SessionRequired,
  SponsorshipUnavailable,
  WalletClaim,
} from "../contract";
import { Chain, ChainUnreachable, Sealed, ifApproved } from "./Chain.server";
import { Backups } from "./Backups.server";
import { Directory, StoreFailure, type WalletRow } from "./Directory.server";
import {
  type Binding,
  checkedBinding,
  unavailability,
} from "./username-standing.server";
import { HumanCheck, type HumanCheckVerdict } from "./HumanCheck.server";
import { Principal } from "./Principal.server";
import { type SealedOpening, openingAttempt } from "./opening-attempt.server";
import { ReconcileOpening, WorkQueue, announcer } from "./work-queue.server";
import { sponsorshipFlow } from "./wallet-sponsorship.server";
import { confirmedReads, live } from "./wallet-reads.server";

export const openingFlow = Effect.gen(function* () {
  const chain = yield* Chain;
  const backups = yield* Backups;
  const directory = yield* Directory;
  const humanCheck = yield* HumanCheck;
  const principal = yield* Principal;
  const { readStanding } = yield* confirmedReads;
  const announce = announcer(yield* WorkQueue);
  const sponsorship = yield* sponsorshipFlow;
  const unchecked = checkedBinding(Effect.succeed(Option.none()));

  const admittedApplicant = (
    address: AccountAddress,
  ): Effect.Effect<HumanCheckVerdict, StoreFailure> =>
    Effect.map(backups.awaitsEnrollment(address), (verified) =>
      verified ? Option.none() : Option.some(new HumanCheckRefused()),
    );

  const admittedHolder = (address: AccountAddress) =>
    Effect.as(principal.speaksFor(address), Option.none<HumanCheckRefused>());

  const admittedDraft = (claim: WalletClaim) =>
    Effect.flatMap(
      directory.bound(claim),
      (
        bound,
      ): Effect.Effect<
        HumanCheckVerdict,
        StoreFailure | SessionRequired | RateLimited
      > =>
        bound
          ? admittedHolder(claim.address)
          : admittedApplicant(claim.address),
    );

  const openedOrBound = Effect.fn("Wallet.openedOrBound")(function* (
    row: WalletRow,
    claim: WalletClaim,
  ): Effect.fn.Return<OpenStep, StoreFailure> {
    const profile = yield* directory.profile(row);

    return profile.username === claim.username
      ? new Opened({ profile })
      : new AddressBound({ profile });
  });

  const activated = (active: Option.Option<Profile>): OpenStep =>
    Option.match(active, {
      onNone: () => new OpeningPending(),
      onSome: (profile) => new Opened({ profile }),
    });

  const activation = Effect.fn("Wallet.activation")(function* (
    row: WalletRow,
  ): Effect.fn.Return<OpenStep, StoreFailure | ChainUnreachable> {
    const attempt = openingAttempt(row);

    if (Option.isSome(attempt) && attempt.value instanceof Sealed) {
      const settlement = yield* chain.settlement(attempt.value);

      if (
        Predicate.isTagged(settlement, "Undecided") &&
        !(yield* chain.pastExpiry(attempt.value))
      )
        return new OpeningPending();
    }

    return activated(yield* directory.activate(row));
  });

  const reconcileOpening = Effect.fn("Wallet.reconcileOpening")(function* ({
    row,
    sealed,
  }: SealedOpening): Effect.fn.Return<
    boolean,
    StoreFailure | ChainUnreachable
  > {
    const settlement = yield* chain.settlement(sealed);

    const dead =
      Predicate.isTagged(settlement, "Rejected") ||
      Predicate.isTagged(settlement, "Expired") ||
      (yield* chain.pastExpiry(sealed));

    const address = Schema.decodeSync(AccountAddress)(row.address);

    if ((yield* readStanding(address)) === "open") {
      const step = activated(yield* directory.activate(row));

      return !Predicate.isTagged(step, "Opened");
    }

    if (dead) {
      yield* directory.discardAttempt(row);

      return false;
    }

    yield* chain.submit(sealed).pipe(Effect.ignore);

    return true;
  });

  const draftedOrPending = (row: WalletRow) => {
    const attempt = openingAttempt(row);

    return Option.isSome(attempt) && attempt.value instanceof OpeningDraft
      ? attempt.value
      : new OpeningPending();
  };

  const draftFor = Effect.fn("Wallet.draftOpening")(function* <E>(
    claim: WalletClaim,
    admission: Effect.Effect<HumanCheckVerdict, E>,
  ) {
    const unproven = yield* admission;

    if (Option.isSome(unproven)) return unproven.value;

    if (!(yield* directory.bound(claim))) {
      const refusal = yield* sponsorship.refusal("opening");

      if (Option.isSome(refusal)) return refusal.value;
    }

    return yield* chain.draftOpening(claim.address);
  });

  const openWith = Effect.fn("Wallet.open")(function* <E>(
    claim: WalletClaim,
    approval: Option.Option<Approval>,
    binding: Binding,
    admission: Effect.Effect<HumanCheckVerdict, E>,
  ): Effect.fn.Return<OpenStep, StoreFailure | ChainUnreachable | E> {
    if (!chain.validAddress(claim.address))
      return new InvalidAddress({ address: claim.address });

    const standing = yield* readStanding(claim.address);

    if (standing === "foreign" || standing === "foreignIncomplete")
      return new NotSponsored();

    const availability = yield* directory.available(claim);

    const refused = unavailability(availability);

    if (Option.isSome(refused)) return refused.value;

    const existing = yield* directory.byAddress(claim.address);
    const usable = standing === "open";

    if (Option.isNone(existing)) {
      const drafted = yield* draftFor(claim, admission);

      if (!(drafted instanceof OpeningDraft)) return drafted;

      const written = yield* directory.start(claim.address, drafted);

      return draftedOrPending(written);
    }

    const row = existing.value;

    if (row.status === "active") {
      if (usable) return yield* openedOrBound(row, claim);

      yield* directory.recover(row);

      return new OpeningPending();
    }

    if (usable && (yield* directory.bound(claim)))
      return yield* activation(row);

    const attempt = openingAttempt(row);

    if (Option.isSome(attempt) && attempt.value instanceof Sealed) {
      const settlement = yield* chain.settlement(attempt.value);

      const unfinished = Predicate.isTagged(settlement, "Undecided");

      if (Predicate.isTagged(settlement, "Applied"))
        return new OpeningPending();

      const expiredOpening =
        unfinished && (yield* chain.pastExpiry(attempt.value));

      if (unfinished && !expiredOpening) {
        yield* chain.submit(attempt.value).pipe(Effect.ignore);

        return new OpeningPending();
      }

      if (expiredOpening && (yield* readStanding(claim.address)) === "open")
        return yield* activation(row);
    }

    if (
      Option.isSome(attempt) &&
      attempt.value instanceof OpeningDraft &&
      (yield* live(attempt.value.request))
    ) {
      const pending = attempt.value;

      if (Option.isNone(approval)) return pending;

      const sealed = yield* chain
        .seal(pending.request, approval.value, claim.address)
        .pipe(ifApproved);

      if (Option.isNone(sealed)) return pending;

      const written = yield* directory.seal(
        row,
        sealed.value,
        claim,
        binding,
        yield* sponsorship.admission(
          `opening:${claim.address}`,
          sealed.value,
          Option.some(claim.address),
        ),
      );

      if (
        Predicate.isTagged(written, "UsernameTaken") ||
        Predicate.isTagged(written, "AddressBound") ||
        written instanceof HumanCheckRefused ||
        written instanceof SponsorshipUnavailable
      )
        return written;

      const committed = openingAttempt(written);

      if (Option.isSome(committed) && committed.value instanceof Sealed) {
        yield* chain.submit(committed.value).pipe(Effect.ignore);
        yield* announce(new ReconcileOpening({ address: claim.address }));
      }

      return new OpeningPending();
    }

    const drafted = yield* draftFor(claim, admission);

    if (!(drafted instanceof OpeningDraft)) return drafted;

    const written = yield* directory.draft(row, drafted);

    return draftedOrPending(written);
  });

  const open = (
    claim: WalletClaim,
    approval: Option.Option<Approval>,
    token: Option.Option<HumanCheckToken>,
  ) =>
    openWith(
      claim,
      approval,
      checkedBinding(humanCheck.verify(token)),
      admittedDraft(claim),
    );

  const resume = (profile: Profile) =>
    openWith(
      new WalletClaim(profile),
      Option.none(),
      unchecked,
      Effect.succeed(Option.none()),
    );

  return {
    open,
    openWith,
    admittedApplicant,
    newOpeningRefusal: sponsorship.refusal("opening"),
    resume,
    reconcileOpening,
  };
});
