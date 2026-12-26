import { databaseLayer } from "@workspace/db";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { AccountAddress } from "../src/contract";
import { networkProfile } from "../src/contract/network-profile";
import { defaultRpcTimeout } from "../src/server/settings.server";
import { capacityReport } from "../src/stellar/capacity-report.server";
import { StroopsPerOperation } from "../src/stellar/fee-bids.server";
import { stellarRpc } from "../src/stellar/ledger.server";

const xlm = (stroops: bigint) => `${Number(stroops) / 10_000_000} XLM`;

const report = await Effect.runPromise(
  Effect.gen(function* () {
    const connectionString = yield* Config.String("DATABASE_URL_UNPOOLED");

    const settings = yield* Config.all({
      reserveSponsor: Config.schema(AccountAddress, "RESERVE_SPONSOR_ADDRESS"),
      feePayer: Config.schema(AccountAddress, "FEE_PAYER_ADDRESS"),
      feeCeiling: Config.schema(
        StroopsPerOperation,
        "FEE_CEILING_STROOPS_PER_OPERATION",
      ),
    });

    const rpc = stellarRpc(
      yield* HttpClient.HttpClient,
      networkProfile.stellar.rpcUrl,
      defaultRpcTimeout,
    );

    return yield* capacityReport(rpc, settings).pipe(
      Effect.provide(databaseLayer({ connectionString })),
    );
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

const {
  available,
  outstandingSponsorship,
  feeRunway,
  unusedWallets,
  previouslyFundedWallets,
  uncertainWallets,
  pendingCleanups: { legacy, dedicated },
} = report;

console.log(`Capacity on ${networkProfile.setting} at ledger ${report.ledger}, base reserve ${xlm(report.baseReserve)}

Reserve sponsor
  Available: ${xlm(available.reserveSponsor)}
  Remaining openings: ${report.remainingOpenings}
  Outstanding sponsorship on the ledger: ${xlm(outstandingSponsorship.onLedger)}
  Authorized but not on the ledger yet: ${xlm(outstandingSponsorship.authorized)}
  Permanent wallet reserves: ${xlm(report.permanentWalletReserves)}
  Pending legacy link cleanups: ${legacy.accounts}, holding ${xlm(legacy.reserves)}
  Pending link cleanups: ${dedicated.accounts}, holding ${xlm(dedicated.reserves)}

Wallets by use, without those known to have opened less than 90 days ago
  Unused, ordinary sign-up: ${unusedWallets.ordinary.accounts}, holding ${xlm(unusedWallets.ordinary.reserves)}
  Unused, payment link sign-up: ${unusedWallets.paymentLink.accounts}, holding ${xlm(unusedWallets.paymentLink.reserves)}
  Previously funded: ${previouslyFundedWallets.accounts}, holding ${xlm(previouslyFundedWallets.reserves)}
  Uncertain history: ${uncertainWallets.accounts}, holding ${xlm(uncertainWallets.reserves)}

Fee payer
  Available: ${xlm(available.feePayer)}
  Fee runway: ${feeRunway.transactions} transactions, if each is charged the ceiling of ${feeRunway.stroopsPerOperation} stroops for ${feeRunway.operationsPerTransaction} operations`);
