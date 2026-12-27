import {
  Account,
  Contract,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import * as Schema from "effect/Schema";
import type { StellarProfile } from "../contract/network-profile";
import type { StellarRpc } from "./ledger.server";
import { baseFee } from "./network";

const Simulation = Schema.Union([
  Schema.Struct({ error: Schema.String }),
  Schema.Struct({
    results: Schema.NonEmptyArray(Schema.Struct({ xdr: Schema.String })),
  }),
]);

export const simulateView = (
  rpc: StellarRpc,
  { passphrase, usdcIssuer }: StellarProfile,
  contract: string,
  method: string,
  ...args: ReadonlyArray<xdr.ScVal>
) =>
  rpc.call(
    "simulateTransaction",
    {
      transaction: new TransactionBuilder(new Account(usdcIssuer, "0"), {
        fee: baseFee,
        networkPassphrase: passphrase,
      })
        .addOperation(new Contract(contract).call(method, ...args))
        .setTimeout(0)
        .build()
        .toXDR(),
    },
    Simulation,
  );
