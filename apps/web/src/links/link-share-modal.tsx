import { Button } from "@workspace/ui/components/button";
import type { SavedLinkTarget } from "@workspace/wallet";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";

import {
  Modal,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
} from "@/components/modal";
import { amountLabel } from "@/send/money";
import { m } from "@/paraglide/messages";

import {
  DeliveryActions,
  DeliveryNote,
  type useLinkReveal,
} from "./link-reveal";
import { revealResult } from "./outcomes";

export function LinkShareModal({
  sharing,
  onRecover,
}: {
  sharing: ReturnType<typeof useLinkReveal>;
  onRecover: (target: SavedLinkTarget) => void;
}) {
  const { reveal, open, share, copy, close } = sharing;

  return (
    <Modal
      open={!Predicate.isTagged(reveal, "Closed")}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <ModalContent testId="link-share-drawer">
        {Match.valueTags(reveal, {
          Closed: () => null,
          Opening: () => (
            <ModalHeader>
              <ModalTitle>{m.link_opening()}</ModalTitle>
              <ModalDescription>{m.link_opening_note()}</ModalDescription>
            </ModalHeader>
          ),
          Opened: ({ link, delivery, delivering }) => (
            <>
              <ModalHeader>
                <ModalTitle>{m.link_share_title()}</ModalTitle>
                <ModalDescription>
                  {m.link_share_description({
                    amount: amountLabel(link.amount, link.asset),
                  })}
                </ModalDescription>
              </ModalHeader>
              <DeliveryNote delivery={delivery} />
              <ModalFooter>
                <DeliveryActions
                  delivering={delivering}
                  onShare={share}
                  onCopy={copy}
                />
                <Button className="w-full" variant="ghost" onClick={close}>
                  {m.common_close()}
                </Button>
              </ModalFooter>
            </>
          ),
          Refused: ({ target, outcome }) => {
            const screen = revealResult(outcome);

            return (
              <>
                <ModalHeader>
                  <ModalTitle>{screen.title}</ModalTitle>
                  <ModalDescription
                    testId="reveal-outcome"
                    outcome={outcome._tag}
                  >
                    {screen.message}
                  </ModalDescription>
                </ModalHeader>
                <ModalFooter>
                  {screen.action === "retry" ? (
                    <Button className="w-full" onClick={() => open(target)}>
                      {m.common_retry()}
                    </Button>
                  ) : (
                    <Button
                      className="w-full"
                      onClick={() => {
                        close();
                        onRecover(target);
                      }}
                    >
                      {m.link_recover_amount({
                        amount: amountLabel(target.amount, target.asset),
                      })}
                    </Button>
                  )}
                  <Button className="w-full" variant="ghost" onClick={close}>
                    {m.common_close()}
                  </Button>
                </ModalFooter>
              </>
            );
          },
        })}
      </ModalContent>
    </Modal>
  );
}
