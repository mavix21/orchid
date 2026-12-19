import { Suspense, startTransition, useState } from "react";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import {
  PaymentRequestId,
  PaymentRequestNotFound,
  type PaymentRequestOpen,
  type PaymentRequestPaid,
  type PaymentRequestCancelled,
  PaymentRequestStep,
  WalletUnavailable,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { PasskeyBrowserGate } from "@/browser/passkey-browser-gate";
import { BrandLogo } from "@/components/brand-logo";
import { deferred } from "@/components/deferred";
import { FlowerAvatar } from "@/components/flower-avatar";
import { GoHome, JoinOrchid, ViewActivity } from "@/components/next-steps";
import {
  Screen,
  ScreenActions,
  ScreenNote,
  ScreenStatus,
} from "@/components/screen";
import { linkPreviewMeta } from "@/links/link-preview";
import { paymentRequestPort } from "@/requests/payment-requests.functions";
import { amountLabel } from "@/send/money";
import { retryable, unavailableMessage } from "@/wallet/unavailable";
import { useSavedUsername } from "@/wallet/use-saved-username";
import { m } from "@/paraglide/messages";

const PaymentRequestAnswer = Schema.Union([
  PaymentRequestStep,
  WalletUnavailable,
]);

type PaymentRequestAnswer = typeof PaymentRequestAnswer.Type;

type FoundRequest =
  | PaymentRequestOpen
  | PaymentRequestPaid
  | PaymentRequestCancelled;

const decodeAnswer = Schema.decodeSync(PaymentRequestAnswer);

const readRequest = (idText: string) =>
  Option.match(Schema.decodeOption(PaymentRequestId)(idText), {
    onNone: () =>
      Effect.succeed<PaymentRequestAnswer>(new PaymentRequestNotFound()),
    onSome: (id) =>
      paymentRequestPort
        .read(id)
        .pipe(Effect.catch((failure) => Effect.succeed(failure))),
  }).pipe(
    Effect.flatMap(Schema.encodeEffect(PaymentRequestAnswer)),
    Effect.orDie,
  );

const named = ({ requester, amount, asset }: FoundRequest) => ({
  username: requester,
  amount: amountLabel(amount, asset),
});

const unavailablePreview = () => ({
  title: m.payment_request_message_title(),
  description: m.payment_request_preview_open_description(),
});

const previewOf = (answer: PaymentRequestAnswer) =>
  Match.valueTags(answer, {
    PaymentRequestOpen: (request) => ({
      title: m.payment_request_preview_open_title(named(request)),
      description: m.payment_request_preview_open_description(),
    }),
    PaymentRequestPaid: (request) => ({
      title: m.payment_request_preview_paid_title(named(request)),
      description: m.payment_request_preview_paid_description(),
    }),
    PaymentRequestCancelled: (request) => ({
      title: m.payment_request_preview_cancelled_title(named(request)),
      description: m.payment_request_preview_cancelled_description(),
    }),
    PaymentRequestNotFound: () => ({
      title: m.payment_request_missing_title(),
      description: m.payment_request_missing_note(),
    }),
    Offline: unavailablePreview,
    ServerUnreachable: unavailablePreview,
    LedgerUnreachable: unavailablePreview,
    ServiceFailed: unavailablePreview,
    SessionRequired: unavailablePreview,
    RateLimited: unavailablePreview,
    InvalidResponse: unavailablePreview,
  });

const payRequest = deferred(() =>
  import("@/requests/pay-request").then(({ PayRequest }) => PayRequest),
);

const PayRequest = payRequest.Suspending;

export const Route = createFileRoute("/pay/$id")({
  ssr: "data-only",
  loader: ({ params }) => Effect.runPromise(readRequest(params.id)),
  head: ({ loaderData, params }) => ({
    meta: linkPreviewMeta({
      ...(loaderData === undefined
        ? unavailablePreview()
        : previewOf(decodeAnswer(loaderData))),
      path: `/pay/${encodeURIComponent(params.id)}`,
      image: "/og-payment-request.png",
    }),
  }),
  component: PaymentRequestPage,
});

function PaymentRequestPage() {
  return (
    <Suspense fallback={null}>
      <PaymentRequest />
    </Suspense>
  );
}

function PaymentRequest() {
  const answer = decodeAnswer(Route.useLoaderData());
  const [paying, setPaying] = useState(false);

  if (paying && Predicate.isTagged(answer, "PaymentRequestOpen"))
    return (
      <PasskeyBrowserGate>
        <PayRequest request={answer} onBack={() => setPaying(false)} />
      </PasskeyBrowserGate>
    );

  const found = (request: FoundRequest, status: React.ReactNode) => (
    <RequestDetails request={request} status={status} />
  );

  const unavailable = (failure: WalletUnavailable) => (
    <RequestUnavailable failure={failure} />
  );

  return (
    <Screen>
      <header className="flex h-14 items-center justify-center md:hidden">
        <BrandLogo />
      </header>
      {Match.valueTags(answer, {
        PaymentRequestOpen: (request) => (
          <>
            {found(
              request,
              <Badge variant="warning">
                {m.payment_request_status_open()}
              </Badge>,
            )}
            <PayAction
              request={request}
              onPay={() => startTransition(() => setPaying(true))}
            />
          </>
        ),
        PaymentRequestPaid: (request) => (
          <>
            {found(
              request,
              <Badge variant="success">
                {m.payment_request_status_paid()}
              </Badge>,
            )}
            <PaidNextStep request={request} />
          </>
        ),
        PaymentRequestCancelled: (request) =>
          found(
            request,
            <Badge variant="neutral">
              {m.payment_request_status_cancelled()}
            </Badge>,
          ),
        PaymentRequestNotFound: () => (
          <ScreenStatus
            title={m.payment_request_missing_title()}
            data-testid="payment-request-missing"
          >
            <ScreenNote>{m.payment_request_missing_note()}</ScreenNote>
          </ScreenStatus>
        ),
        Offline: unavailable,
        ServerUnreachable: unavailable,
        LedgerUnreachable: unavailable,
        ServiceFailed: unavailable,
        SessionRequired: unavailable,
        RateLimited: unavailable,
        InvalidResponse: unavailable,
      })}
    </Screen>
  );
}

function PayAction({
  request,
  onPay,
}: {
  request: PaymentRequestOpen;
  onPay: () => void;
}) {
  const saved = useSavedUsername();

  const payable =
    saved.read && !Option.contains(saved.username, request.requester);

  return (
    <ScreenActions>
      <div className="min-h-14 w-full">
        {payable ? (
          <Button
            className="w-full"
            data-testid="pay-request"
            onPointerDown={payRequest.preload}
            onClick={onPay}
          >
            {m.pay_request_action()}
          </Button>
        ) : null}
      </div>
    </ScreenActions>
  );
}

function PaidNextStep({ request }: { request: PaymentRequestPaid }) {
  const saved = useSavedUsername();

  return (
    <ScreenActions>
      <div className="flex min-h-30 w-full flex-col justify-end gap-2">
        {saved.read
          ? Option.match(saved.username, {
              onNone: () => <JoinOrchid />,
              onSome: (username) => (
                <>
                  <GoHome />
                  {username === request.requester ? null : <ViewActivity />}
                </>
              ),
            })
          : null}
      </div>
    </ScreenActions>
  );
}

function RequestDetails({
  request,
  status,
}: {
  request: FoundRequest;
  status: React.ReactNode;
}) {
  const { username, amount } = named(request);

  return (
    <main
      className="flex flex-1 flex-col items-center justify-center gap-4 px-5 py-8 text-center"
      data-testid="payment-request"
      data-state={request._tag}
      data-requester={username}
    >
      <div data-testid="payment-request-avatar">
        <FlowerAvatar username={username} size="xl" />
      </div>
      <div className="flex flex-col items-center gap-1">
        <h1 className="text-body-lg text-muted-foreground">
          {m.payment_request_asks({ username })}
        </h1>
        <p
          className="font-display text-display"
          data-testid="payment-request-amount"
          data-amount={amount}
        >
          {amount}
        </p>
      </div>
      {request.note === undefined ? null : (
        <p
          className="text-body-lg text-pretty wrap-anywhere"
          data-testid="payment-request-note"
          data-note={request.note}
        >
          {request.note}
        </p>
      )}
      {status}
    </main>
  );
}

function RequestUnavailable({ failure }: { failure: WalletUnavailable }) {
  const router = useRouter();

  return (
    <>
      <ScreenStatus title={m.payment_request_unavailable_title()}>
        <ScreenNote>{unavailableMessage(failure)}</ScreenNote>
      </ScreenStatus>
      {retryable(failure) ? (
        <ScreenActions>
          <Button className="w-full" onClick={() => void router.invalidate()}>
            {m.common_retry()}
          </Button>
        </ScreenActions>
      ) : null}
    </>
  );
}
