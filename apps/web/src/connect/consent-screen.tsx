import { useEffect, useState } from "react";
import { Button } from "@workspace/ui/components/button";
import { type WalletUnavailable, loadFromServer } from "@workspace/wallet";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  Screen,
  ScreenActions,
  ScreenNote,
  ScreenStatus,
} from "@/components/screen";
import { m } from "@/paraglide/messages";
import { sessionRefusal } from "@/wallet/session-refusal";
import { unavailableMessage } from "@/wallet/unavailable";
import { deviceHoldsWallet } from "@/wallet/wallet-cookie";

import { useSavedUsername } from "@/wallet/use-saved-username";

import {
  ConsentLapsed,
  ConsentSearch,
  type ConsentShown,
} from "./consent-steps";

const loaded = loadFromServer(() => import("./consent-client"));

type ConsentView = Data.TaggedEnum<{
  Opening: {};
  Asking: {
    readonly shown: ConsentShown;
    readonly busy: boolean;
    readonly problem: Option.Option<string>;
  };
  Leaving: {};
  Closed: { readonly text: string };
}>;

const ConsentView = Data.taggedEnum<ConsentView>();

const leave = (redirectTo: string) => {
  window.location.assign(redirectTo);

  return ConsentView.Leaving();
};

const unreachable = (failure: WalletUnavailable) =>
  ConsentView.Closed({ text: unavailableMessage(failure) });

const opening = (search: string) =>
  Option.match(Schema.decodeOption(ConsentSearch)(search), {
    onNone: () =>
      Effect.succeed(ConsentView.Closed({ text: m.consent_unavailable() })),
    onSome: (valid) =>
      loaded.pipe(
        Effect.flatMap((client) => client.openConsent(valid)),
        Effect.map((step) =>
          Match.valueTags(step, {
            ConsentShown: (shown) =>
              ConsentView.Asking({
                shown,
                busy: false,
                problem: Option.none(),
              }),
            ConsentUnavailable: () =>
              ConsentView.Closed({ text: m.consent_unavailable() }),
          }),
        ),
        Effect.catch((failure) => Effect.succeed(unreachable(failure))),
      ),
  });

const allowing = (shown: ConsentShown) =>
  Effect.gen(function* () {
    const { consentEffects } = yield* loaded;

    const issued = yield* consentEffects.challenge(shown.handle);

    if (issued instanceof ConsentLapsed)
      return ConsentView.Closed({ text: m.consent_lapsed() });

    const outcome = yield* consentEffects.approve(
      shown.handle,
      issued.challenge,
    );

    return Match.value(outcome).pipe(
      Match.tag("ConsentApproved", ({ redirectTo }) => leave(redirectTo)),
      Match.tag("ConsentLapsed", () =>
        ConsentView.Closed({ text: m.consent_lapsed() }),
      ),
      Match.orElse((refused) =>
        ConsentView.Asking({
          shown,
          busy: false,
          problem: Option.some(sessionRefusal(refused)),
        }),
      ),
    );
  }).pipe(
    Effect.catch((failure) =>
      Effect.succeed(
        ConsentView.Asking({
          shown,
          busy: false,
          problem: Option.some(unavailableMessage(failure)),
        }),
      ),
    ),
  );

const declining = (shown: ConsentShown) =>
  loaded.pipe(
    Effect.flatMap((client) => client.denyConsent(shown.handle)),
    Effect.map((step) =>
      Match.valueTags(step, {
        ConsentDeclined: ({ redirectTo }) => leave(redirectTo),
        ConsentLapsed: () => ConsentView.Closed({ text: m.consent_lapsed() }),
      }),
    ),
    Effect.catch((failure) =>
      Effect.succeed(
        ConsentView.Asking({
          shown,
          busy: false,
          problem: Option.some(unavailableMessage(failure)),
        }),
      ),
    ),
  );

export function ConsentScreen() {
  const { username } = useSavedUsername();
  const [view, setView] = useState<ConsentView>(ConsentView.Opening());

  useEffect(() => {
    if (!deviceHoldsWallet()) {
      setView(ConsentView.Closed({ text: m.consent_no_wallet() }));

      return;
    }

    void Effect.runPromise(
      opening(`?${window.location.hash.replace(/^#/u, "")}`),
    ).then(setView);
  }, []);

  const decide = (shown: ConsentShown, deciding: typeof allowing) => {
    setView(ConsentView.Asking({ shown, busy: true, problem: Option.none() }));
    void Effect.runPromise(deciding(shown)).then(setView);
  };

  return (
    <Screen>
      {Match.valueTags(view, {
        Opening: () => <ScreenStatus title={m.consent_opening()} />,
        Leaving: () => <ScreenStatus title={m.consent_leaving()} />,
        Closed: ({ text }) => <ScreenStatus title={text} />,
        Asking: ({ shown, busy, problem }) => (
          <>
            <ScreenStatus data-testid="consent" title={m.consent_title()}>
              <p className="text-body font-medium text-pretty">
                {Option.match(shown.clientDomain, {
                  onNone: () => m.consent_unverified(),
                  onSome: (domain) => m.consent_requested_by({ domain }),
                })}
              </p>
              <ScreenNote>
                {m.consent_named({ client: shown.clientName })}{" "}
                {m.consent_redirect({ host: shown.redirectHost })}
              </ScreenNote>
              <p className="text-body font-medium text-pretty">
                {shown.redirectIsLoopback
                  ? m.consent_loopback()
                  : m.consent_started_here()}
              </p>
              {Option.match(username, {
                onNone: () => null,
                onSome: (name) => (
                  <ScreenNote>
                    {m.consent_account({ username: name })}
                  </ScreenNote>
                ),
              })}
              <ScreenNote>{m.consent_can()}</ScreenNote>
              <ScreenNote>{m.consent_cannot()}</ScreenNote>
              <ScreenNote>{m.consent_shared_with()}</ScreenNote>
              {Option.match(problem, {
                onNone: () => null,
                onSome: (text) => (
                  <p role="alert" className="text-body text-destructive">
                    {text}
                  </p>
                ),
              })}
            </ScreenStatus>
            <ScreenActions>
              <Button
                className="w-full"
                data-testid="consent-allow"
                disabled={busy}
                onClick={() => decide(shown, allowing)}
              >
                {busy ? m.session_verifying() : m.consent_allow()}
              </Button>
              <Button
                className="w-full"
                variant="ghost"
                disabled={busy}
                onClick={() => decide(shown, declining)}
              >
                {m.consent_deny()}
              </Button>
            </ScreenActions>
          </>
        ),
      })}
    </Screen>
  );
}
