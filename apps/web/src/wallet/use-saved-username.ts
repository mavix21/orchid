import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { deviceMayHoldWallet } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { DeviceFailure, useWalletTask } from "@/send/use-wallet-task";
import { walletEffects } from "@/wallet";

type SavedUsername = {
  readonly read: boolean;
  readonly username: Option.Option<string>;
};

const savedUsername = Effect.promise(deviceMayHoldWallet).pipe(
  Effect.flatMap((mayHold) =>
    mayHold
      ? walletEffects
          .saved()
          .pipe(
            Effect.map((answer) =>
              Predicate.isTagged(answer, "SavedWallet")
                ? Option.some(answer.username)
                : Option.none<string>(),
            ),
          )
      : Effect.succeed(Option.none<string>()),
  ),
);

export function useSavedUsername() {
  const task = useWalletTask();

  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });

  const [saved, setSaved] = useState<SavedUsername>({
    read: false,
    username: Option.none(),
  });

  useEffect(() => {
    task.run(savedUsername, (answer) =>
      setSaved({
        read: true,
        username: answer instanceof DeviceFailure ? Option.none() : answer,
      }),
    );
  }, [pathname]);

  return saved;
}
