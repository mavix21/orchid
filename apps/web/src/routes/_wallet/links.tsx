import { useEffect, useEffectEvent, useRef } from "react";
import {
  ChevronLeftIcon,
  LinkIcon,
  PlusIcon,
  ShareIcon,
  Undo2Icon,
} from "lucide-react";
import {
  Link,
  createFileRoute,
  useLocation,
  useRouter,
} from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemMedia,
  ItemTitle,
} from "@workspace/ui/components/item";
import { Skeleton } from "@workspace/ui/components/skeleton";
import type {
  ListedPaymentLink,
  ReceivedPaymentLink,
  ResolvePaymentLinkOutcome,
  SavedLinkTarget,
} from "@workspace/wallet";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { takeBackOf } from "@/links/take-back-handoff";
import { DollarFigure } from "@/components/dollar-figure";
import { OrchidBloom } from "@/components/orchid-bloom";
import { TokenMark } from "@/components/token-mark";
import { Screen } from "@/components/screen";
import { LoadFailure } from "@/components/load-failure";
import { dayAndTime } from "@/locale/format";
import { TopNav } from "@/components/top-nav";
import { deferred } from "@/components/deferred";
import type { RecoverableLink } from "@/links/outcomes";
import { BloomEnvelope } from "@/links/bloom-envelope";
import { ResultButton } from "@/links/link-result";
import { useLinkReveal } from "@/links/link-reveal";
import { RecoveryAnswer, useRecovery } from "@/links/recovery";
import { OpenRequests } from "@/requests/open-requests";
import { exactAmountLabel, exactDollarTotal } from "@/portfolio/exchange-rates";
import { paymentRequestEffects } from "@/wallet/payment-requests";
import {
  UnavailableNotice,
  walletProblem,
  whenUnavailable,
} from "@/wallet/unavailable";
import { m } from "@/paraglide/messages";

const LinkShareModal = deferred(() =>
  import("@/links/link-share-modal").then(
    ({ LinkShareModal }) => LinkShareModal,
  ),
).Component;

export const Route = createFileRoute("/_wallet/links")({
  ssr: false,
  pendingMs: 0,
  pendingComponent: () => <LinksFrame loading />,
  preload: false,
  loader: async ({ context }) => {
    const requested = Effect.runPromise(paymentRequestEffects.open());
    const latest = await context.walletClient.resolvePaymentLink();
    const links = await context.walletClient.paymentLinks();

    return { latest, links, requests: await requested };
  },
  component: PaymentLinks,
});

type NoticeAction = Data.TaggedEnum<{
  Recover: { readonly link: SavedLinkTarget; readonly savedOnDevice: boolean };
  Recheck: {};
  Browse: {};
}>;

const NoticeAction = Data.taggedEnum<NoticeAction>();

class LatestNotice {
  constructor(
    readonly title: string,
    readonly message: string,
    readonly action: NoticeAction,
  ) {}
}

const latestNotice = (
  latest: ResolvePaymentLinkOutcome,
): Option.Option<LatestNotice> =>
  Match.valueTags(latest, {
    LatestPaymentLink: (resolved) =>
      Option.some(
        resolved.savedOnDevice
          ? new LatestNotice(
              m.links_latest_open_title(),
              m.link_saved_note(),
              NoticeAction.Recover({ link: resolved, savedOnDevice: true }),
            )
          : new LatestNotice(
              m.links_latest_lost_title(),
              m.link_lost(),
              NoticeAction.Recover({ link: resolved, savedOnDevice: false }),
            ),
      ),
    Pending: () =>
      Option.some(
        new LatestNotice(
          m.link_last_creating_title(),
          m.links_latest_creating(),
          NoticeAction.Recheck(),
        ),
      ),
    ApprovalOutstanding: () =>
      Option.some(
        new LatestNotice(
          m.links_operation_title(),
          m.links_operation_note(),
          NoticeAction.Recheck(),
        ),
      ),
    PaymentLinkReceiptInvalid: () =>
      Option.some(
        new LatestNotice(
          m.links_latest_unconfirmed_title(),
          m.links_latest_unconfirmed(),
          NoticeAction.Browse(),
        ),
      ),
    PaymentLinkNotFound: () => Option.none(),
    InvalidAddress: () => Option.none(),
    NoWallet: () => Option.none(),
    UnsupportedDevice: () => Option.none(),
    ...whenUnavailable(() => Option.none()),
  });

const createdOn = (link: ListedPaymentLink, withSeconds: boolean) =>
  dayAndTime(DateTime.toDate(link.createdAt), withSeconds);

const linkLabel = (link: ListedPaymentLink) =>
  `${exactAmountLabel(link.amount, link.asset)} ${createdOn(link, false)}`;

const listedLinks = (links: ReadonlyArray<ListedPaymentLink>) =>
  links.map((link) => ({
    link,
    created: createdOn(
      link,
      links.some(
        (other) =>
          other.unclaimedFunds !== link.unclaimedFunds &&
          linkLabel(other) === linkLabel(link),
      ),
    ),
  }));

function LinksFrame({
  loading = false,
  children,
}: {
  loading?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <Screen>
      <TopNav
        title={m.links_title()}
        label={m.common_back()}
        icon={<ChevronLeftIcon absoluteStrokeWidth />}
        link={<Link to="/home" />}
      />
      {loading ? (
        <div
          aria-label={m.links_loading()}
          className="flex flex-col gap-6 px-5 pt-2"
        >
          <Skeleton variant="tile" className="h-56 w-full" />
          <div className="flex flex-col gap-3">
            <Skeleton variant="tile" className="h-32 w-full" />
            <Skeleton variant="tile" className="h-32 w-full" />
          </div>
        </div>
      ) : (
        children
      )}
    </Screen>
  );
}

function PaymentLinks() {
  const { latest, links, requests } = Route.useLoaderData();
  const state = useLocation({ select: (location) => location.state });
  const router = useRouter();
  const { started, begin, confirm, reset } = useRecovery();
  const sharing = useLinkReveal();

  const handedOver = useRef(false);

  const takeBackHandedOver = useEffectEvent(() => {
    if (handedOver.current || !Predicate.isTagged(links, "ListedPaymentLinks"))
      return;

    const target = links.links.find((link) =>
      Option.contains(takeBackOf(state), link.unclaimedFunds),
    );

    if (target === undefined) return;

    begin(target);
    handedOver.current = true;
  });

  useEffect(takeBackHandedOver, [links]);

  if (Option.isSome(started))
    return (
      <LinksFrame>
        <RecoveryAnswer
          recovery={started.value}
          onBegin={begin}
          onConfirm={confirm}
          onCancel={reset}
          done={
            <ResultButton
              onClick={() =>
                void router.invalidate({ forcePending: true }).finally(reset)
              }
            >
              {m.common_done()}
            </ResultButton>
          }
        />
      </LinksFrame>
    );

  return (
    <LinksFrame>
      {Predicate.isTagged(links, "ListedPaymentLinks") ? (
        <LinkList
          requests={<OpenRequests outcome={requests} />}
          links={links.links}
          received={links.received}
          notice={latestNotice(latest)}
          onRecheck={() => void router.invalidate()}
          onChoose={begin}
          onShare={sharing.open}
        />
      ) : (
        <>
          <div className="px-5 pt-2">
            <OpenRequests outcome={requests} />
          </div>
          <LoadFailure
            title={m.links_load_failed()}
            notice={new UnavailableNotice(walletProblem(links), true)}
          />
        </>
      )}
      <LinkShareModal sharing={sharing} onRecover={(target) => begin(target)} />
    </LinksFrame>
  );
}

const receivedOn = (link: ReceivedPaymentLink) =>
  dayAndTime(DateTime.toDate(link.receivedAt));

function ReceivedLinks({
  received,
}: {
  received: ReadonlyArray<ReceivedPaymentLink>;
}) {
  return received.length === 0 ? null : (
    <section
      aria-labelledby="received-links-title"
      className="flex flex-col gap-3"
    >
      <h2 id="received-links-title" className="text-label-lg">
        {m.links_received_title()}
      </h2>
      <div role="list" className="flex flex-col gap-3">
        {received.map((link) => (
          <Item
            key={link.id}
            variant="outline"
            role="listitem"
            data-testid="received-link"
            data-address={link.address}
          >
            <ItemMedia>
              <span className="grid size-10 place-items-center rounded-full bg-accent">
                <OrchidBloom motion="rest" className="size-8" />
              </span>
            </ItemMedia>
            <ItemContent>
              <ItemTitle className="whitespace-nowrap">
                {exactAmountLabel(link.amount, link.asset)}
              </ItemTitle>
              <ItemDescription>
                {m.links_received_on({ date: receivedOn(link) })}
              </ItemDescription>
            </ItemContent>
          </Item>
        ))}
      </div>
    </section>
  );
}

function UnclaimedFigure({
  links,
}: {
  links: ReadonlyArray<ListedPaymentLink>;
}) {
  return Option.match(exactDollarTotal(links), {
    onNone: () => (
      <>
        <h1 className="text-label text-muted-foreground">
          {m.links_unclaimed_count()}
        </h1>
        <p className="font-display text-display">{links.length}</p>
      </>
    ),
    onSome: (dollars) => (
      <>
        <h1 className="text-label text-muted-foreground">
          {m.links_unclaimed_total()}
        </h1>
        <DollarFigure dollars={dollars} className="text-display" />
      </>
    ),
  });
}

function UnclaimedTotal({
  links,
}: {
  links: ReadonlyArray<ListedPaymentLink>;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-4xl bg-card p-4.5">
      <div className="flex flex-wrap-reverse items-center gap-2">
        <div className="flex flex-1 flex-col gap-1">
          {links.length === 0 ? (
            <>
              <h1 className="font-display text-h1 text-balance">
                {m.links_empty_title()}
              </h1>
              <p className="text-body text-pretty text-muted-foreground">
                {m.links_empty_note()}
              </p>
            </>
          ) : (
            <>
              <UnclaimedFigure links={links} />
              <p className="text-body text-pretty text-muted-foreground">
                {m.links_open_note()}
              </p>
            </>
          )}
        </div>
        <BloomEnvelope className="mx-auto size-32 shrink-0 md:size-40" />
      </div>
      <Button
        className="w-full"
        nativeButton={false}
        render={<Link to="/send" />}
      >
        <PlusIcon />
        {m.links_create()}
      </Button>
    </section>
  );
}

function LatestLink({
  notice,
  onChoose,
  onShare,
  onRecheck,
}: {
  notice: LatestNotice;
  onChoose: (link: RecoverableLink) => void;
  onShare: (link: SavedLinkTarget) => void;
  onRecheck: () => void;
}) {
  return (
    <section
      aria-labelledby="latest-link-title"
      data-testid="latest-link"
      className="flex flex-col gap-4 rounded-lg bg-card p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id="latest-link-title" className="text-label-lg">
          {notice.title}
        </h2>
        <p className="text-body text-muted-foreground">{notice.message}</p>
      </div>
      {Match.valueTags(notice.action, {
        Recover: ({ link, savedOnDevice }) => (
          <div className="flex flex-col gap-2">
            {savedOnDevice ? (
              <Button
                variant="secondary"
                size="sm"
                className="w-full"
                onClick={() => onShare(link)}
                data-testid="reshare-latest-link"
              >
                <ShareIcon />
                {m.link_share()}
              </Button>
            ) : null}
            <Button
              variant={savedOnDevice ? "ghost" : "secondary"}
              size="sm"
              className="w-full"
              onClick={() => onChoose(link)}
              data-testid="recover-latest-link"
            >
              <Undo2Icon />
              {m.link_recover_amount({
                amount: exactAmountLabel(link.amount, link.asset),
              })}
            </Button>
          </div>
        ),
        Recheck: () => (
          <Button
            variant="secondary"
            size="sm"
            className="w-full"
            onClick={onRecheck}
          >
            {m.receive_check_again()}
          </Button>
        ),
        Browse: () => null,
      })}
    </section>
  );
}

function OpenLinkRow({
  link,
  created,
  onChoose,
  onShare,
}: {
  link: ListedPaymentLink;
  created: string;
  onChoose: (link: RecoverableLink) => void;
  onShare: (link: SavedLinkTarget) => void;
}) {
  const amount = exactAmountLabel(link.amount, link.asset);

  return (
    <Item variant="outline" role="listitem">
      <TokenMark asset={link.asset}>
        <LinkIcon />
      </TokenMark>
      <ItemContent>
        <ItemTitle className="whitespace-nowrap">{amount}</ItemTitle>
        <ItemDescription>{created}</ItemDescription>
      </ItemContent>
      <ItemFooter className="flex-wrap">
        {link.savedOnDevice ? (
          <Button
            size="sm"
            variant="secondary"
            className="flex-1"
            onClick={() => onShare(link)}
            aria-label={m.links_share_again_label({ amount, created })}
            data-testid="reshare-link"
          >
            <ShareIcon />
            {m.links_share_again()}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant={link.savedOnDevice ? "ghost" : "secondary"}
          className="flex-1"
          onClick={() => onChoose(link)}
          aria-label={m.links_recover_label({ amount, created })}
          data-testid="recover-link"
        >
          <Undo2Icon />
          {m.link_recover()}
        </Button>
      </ItemFooter>
    </Item>
  );
}

function LinkList({
  requests,
  links,
  received,
  notice,
  onChoose,
  onShare,
  onRecheck,
}: {
  requests: React.ReactNode;
  links: ReadonlyArray<ListedPaymentLink>;
  received: ReadonlyArray<ReceivedPaymentLink>;
  notice: Option.Option<LatestNotice>;
  onChoose: (link: RecoverableLink) => void;
  onShare: (link: SavedLinkTarget) => void;
  onRecheck: () => void;
}) {
  const latest = Option.flatMap(notice, ({ action }) =>
    Predicate.isTagged(action, "Recover")
      ? Option.some(action.link)
      : Option.none(),
  );

  const listed = links.filter(
    (link) =>
      !Option.exists(
        latest,
        (shown) => shown.unclaimedFunds === link.unclaimedFunds,
      ),
  );

  return (
    <main
      data-testid="payment-links"
      className="flex flex-1 flex-col gap-6 px-5 pt-2 pb-8"
    >
      <UnclaimedTotal links={links} />
      {Option.isSome(notice) ? (
        <LatestLink
          notice={notice.value}
          onChoose={onChoose}
          onShare={onShare}
          onRecheck={onRecheck}
        />
      ) : null}
      {listed.length === 0 ? null : (
        <section
          aria-labelledby="open-links-title"
          className="flex flex-col gap-3"
        >
          <h2 id="open-links-title" className="text-label-lg">
            {m.links_open_title()}
          </h2>
          <div role="list" className="flex flex-col gap-3">
            {listedLinks(listed).map(({ link, created }) => (
              <OpenLinkRow
                key={link.unclaimedFunds}
                link={link}
                created={created}
                onChoose={onChoose}
                onShare={onShare}
              />
            ))}
          </div>
        </section>
      )}
      {requests}
      <ReceivedLinks received={received} />
    </main>
  );
}
