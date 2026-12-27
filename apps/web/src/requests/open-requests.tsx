import { useState } from "react";
import { ArrowDownLeftIcon, ShareIcon } from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemTitle,
} from "@workspace/ui/components/item";
import type {
  OpenPaymentRequestsOutcome,
  PaymentRequestId,
  PaymentRequestOpen,
} from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";

import { dayAndTime } from "@/locale/format";
import { exactAmountLabel } from "@/portfolio/exchange-rates";
import { useWalletTask } from "@/send/use-wallet-task";
import { paymentRequestEffects } from "@/wallet/payment-requests";
import { whenUnavailable } from "@/wallet/unavailable";
import { TokenMark } from "@/components/token-mark";
import { ScreenProblem } from "@/components/screen";
import { m } from "@/paraglide/messages";

import { type RequestRefusal, requestRefusal } from "./request-refusal";
import { RequestShareModal, useRequestShare } from "./request-share";

const createdOn = (request: PaymentRequestOpen) =>
  dayAndTime(DateTime.toDate(request.createdAt));

export function OpenRequests({
  outcome,
}: {
  outcome: OpenPaymentRequestsOutcome;
}) {
  const unavailable = (refusal: RequestRefusal) => (
    <RequestsUnavailable message={requestRefusal(refusal)} />
  );

  return Match.valueTags(outcome, {
    OpenPaymentRequests: ({ requests }) =>
      requests.length === 0 ? null : <RequestList requests={requests} />,
    NotOpened: () => null,
    NoWallet: unavailable,
    UnsupportedDevice: unavailable,
    ...whenUnavailable(unavailable),
  });
}

function RequestList({
  requests,
}: {
  requests: ReadonlyArray<PaymentRequestOpen>;
}) {
  const router = useRouter();
  const task = useWalletTask();
  const sharing = useRequestShare();
  const [cancelling, setCancelling] = useState(false);
  const [problem, setProblem] = useState(Option.none<string>());

  const settled = () =>
    void router.invalidate().finally(() => setCancelling(false));

  const refuse = (refusal: RequestRefusal) => {
    setCancelling(false);
    setProblem(Option.some(requestRefusal(refusal)));
  };

  const cancel = (id: PaymentRequestId) => {
    setCancelling(true);
    setProblem(Option.none());
    task.run(paymentRequestEffects.cancel(id), (answer) =>
      Match.valueTags(answer, {
        PaymentRequestCancelled: settled,
        PaymentRequestPaid: settled,
        PaymentRequestNotFound: settled,
        PaymentRequestBeingPaid: () => {
          setCancelling(false);
          setProblem(Option.some(m.payment_request_being_paid()));
        },
        NotOpened: refuse,
        NoWallet: refuse,
        UnsupportedDevice: refuse,
        DeviceFailure: refuse,
        ...whenUnavailable(refuse),
      }),
    );
  };

  return (
    <section
      aria-labelledby="open-requests-title"
      className="flex flex-col gap-3"
    >
      <h2 id="open-requests-title" className="text-label-lg">
        {m.payment_requests_open_title()}
      </h2>
      <ScreenProblem problem={problem} />
      <div role="list" className="flex flex-col gap-3">
        {requests.map((request) => {
          const labelled = {
            amount: exactAmountLabel(request.amount, request.asset),
            created: createdOn(request),
          };

          return (
            <Item
              key={request.id}
              variant="outline"
              role="listitem"
              data-testid="open-request-row"
              data-request={request.id}
            >
              <TokenMark asset={request.asset}>
                <ArrowDownLeftIcon />
              </TokenMark>
              <ItemContent>
                <ItemTitle className="whitespace-nowrap">
                  {labelled.amount}
                </ItemTitle>
                {request.note === undefined ? null : (
                  <ItemDescription>{request.note}</ItemDescription>
                )}
                <ItemDescription>{labelled.created}</ItemDescription>
              </ItemContent>
              <ItemFooter className="flex-wrap">
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  disabled={cancelling}
                  onClick={() => sharing.open(request)}
                  aria-label={m.payment_request_share_again_label(labelled)}
                  data-testid="reshare-request"
                >
                  <ShareIcon />
                  {m.payment_request_share_again()}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="flex-1"
                  disabled={cancelling}
                  onClick={() => cancel(request.id)}
                  aria-label={m.payment_request_cancel_label(labelled)}
                  data-testid="cancel-request"
                >
                  {m.payment_request_cancel()}
                </Button>
              </ItemFooter>
            </Item>
          );
        })}
      </div>
      <RequestShareModal sharing={sharing} />
    </section>
  );
}

function RequestsUnavailable({ message }: { message: string }) {
  const router = useRouter();

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-label-lg">
        {m.payment_requests_unavailable_title()}
      </h2>
      <p role="alert" className="text-body text-muted-foreground">
        {message}
      </p>
      <Button variant="secondary" onClick={() => void router.invalidate()}>
        {m.common_retry()}
      </Button>
    </section>
  );
}
