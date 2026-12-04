import { InfoIcon } from "lucide-react";
import { Button } from "@workspace/ui/components/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@workspace/ui/components/popover";

import { m } from "@/paraglide/messages";

export function WillowAbout({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label={m.agent_about()}
            data-testid="willow-about"
          />
        }
      >
        <InfoIcon />
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        data-testid="willow-disclosure"
      >
        <p className="text-caption text-muted-foreground">
          {m.agent_disclosure()}
        </p>
      </PopoverContent>
    </Popover>
  );
}
