import { useState } from "react";
import { AppWindowIcon, ChevronRightIcon } from "lucide-react";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from "@workspace/ui/components/item";

import { deferred } from "@/components/deferred";
import {
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalHeader,
  ModalTitle,
} from "@/components/modal";
import { m } from "@/paraglide/messages";
import { useSessionLapsed } from "@/wallet/session-lapse";

const ConnectedAppsList = deferred(() =>
  import("./connected-apps-list").then(({ ConnectedAppsList: List }) => List),
).Component;

export function ConnectedApps() {
  const [open, setOpen] = useState(false);
  const lapsed = useSessionLapsed();

  return (
    <>
      <Item
        variant="outline"
        className="text-left"
        data-testid="open-connected-apps"
        render={
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          />
        }
      >
        <ItemMedia variant="muted">
          <AppWindowIcon />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>{m.connected_apps_title()}</ItemTitle>
        </ItemContent>
        <ItemActions>
          <ChevronRightIcon absoluteStrokeWidth />
        </ItemActions>
      </Item>
      <Modal open={open && !lapsed} onOpenChange={setOpen}>
        <ModalContent>
          <ModalHeader>
            <ModalTitle>{m.connected_apps_title()}</ModalTitle>
            <ModalDescription>
              {m.connected_apps_description()}
            </ModalDescription>
          </ModalHeader>
          <ModalBody>
            <ConnectedAppsList />
          </ModalBody>
        </ModalContent>
      </Modal>
    </>
  );
}
