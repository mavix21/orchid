import {
  Asset,
  Horizon,
  Keypair,
  NotFoundError,
  Operation,
  rpc,
  StrKey,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  type NetworkSetting,
  networkProfiles,
} from "../src/contract/network-profile";
import { channelKeypairs } from "../src/stellar/channel-pool.server";
import { sandboxPartnerKeypair } from "../src/stellar/sandbox-partner";
import { network, networkPassphrase, usdc } from "../src/stellar/network";

export { draftSwap } from "../src/stellar/swap";

export { usdc };

const testnetRequestTimeout = 20_000;

export const horizon = new Horizon.Server(
  "https://horizon-testnet.stellar.org",
);

horizon.httpClient.defaults.timeout = testnetRequestTimeout;

const friendbotAttempts = 3;

const friendbotBackoff = 5_000;

const pause = (milliseconds: number) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const requestFunding = (address: string) =>
  fetch(`https://friendbot.stellar.org/?addr=${address}`, {
    signal: AbortSignal.timeout(testnetRequestTimeout),
  }).then(
    (response) => `HTTP ${response.status}`,
    () => "no response",
  );

const visibleAccount = async (address: string) => {
  try {
    return await horizon.loadAccount(address);
  } catch (error) {
    if (error instanceof NotFoundError) return undefined;

    throw new Error(`Horizon could not load ${address}`, { cause: error });
  }
};

const fundWithin = async (
  address: string,
  attemptsLeft: number,
): Promise<Horizon.AccountResponse> => {
  const outcome = await requestFunding(address);
  const account = await visibleAccount(address);

  if (account !== undefined) return account;

  if (attemptsLeft === 1)
    throw new Error(`Friendbot did not fund ${address}: ${outcome}`);

  await pause(friendbotBackoff);

  return fundWithin(address, attemptsLeft - 1);
};

export const fundWithFriendbot = (address: string) =>
  fundWithin(address, friendbotAttempts);

export const fundedTestnetKeypair = async () => {
  const keypair = Keypair.random();

  await fundWithFriendbot(keypair.publicKey());

  return keypair;
};

export const generatedSecret = () => Keypair.random().secret();

export const generatedLinkCleanupKeys = () => {
  const fallback = Keypair.random();

  return {
    secret: generatedSecret(),
    fallbackAddress: fallback.publicKey(),
    fallbackSecret: fallback.secret(),
  };
};

export const testnetAddress = (secret: string) =>
  Keypair.fromSecret(secret).publicKey();

export const isOpenOnTestnet = async (address: string) =>
  (await visibleAccount(address)) !== undefined;

export const fundWithUsdcTrustline = async (keypair: Keypair) => {
  const trustline = new TransactionBuilder(
    await fundWithFriendbot(keypair.publicKey()),
    { fee: "10000", networkPassphrase },
  )
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .setTimeout(60)
    .build();

  trustline.sign(keypair);

  return horizon.submitTransaction(trustline);
};

export const fundWithUsdc = async (address: string, amount: string) => {
  const funder = Keypair.random();

  const source = await fundWithFriendbot(funder.publicKey());

  const payment = new TransactionBuilder(source, {
    fee: "10000",
    networkPassphrase,
  })
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: "100",
        destination: address,
        destAsset: usdc,
        destAmount: amount,
        path: [],
      }),
    )
    .setTimeout(60)
    .build();

  payment.sign(funder);

  const funded = await horizon.submitTransaction(payment);
  const ledger = new rpc.Server(networkProfiles.testnet.stellar.rpcUrl);
  const visible = await ledger.pollTransaction(funded.hash);

  if (visible.status !== rpc.Api.GetTransactionStatus.SUCCESS)
    throw new Error("The test wallet funding did not settle on the wallet RPC");

  return funded;
};

export const publicAddress = (name: string, value: string) => {
  if (!StrKey.isValidEd25519PublicKey(value))
    throw new Error(`${name} is not a Stellar public key.`);

  return value;
};

export interface OperatingAccountKeys {
  readonly address: string;
  readonly secret: string;
}

const accountSignedBy = async (
  { address, secret }: OperatingAccountKeys,
  thresholds: ReadonlyArray<"low_threshold" | "med_threshold">,
) => {
  const account = await horizon.loadAccount(address);
  const key = Keypair.fromSecret(secret).publicKey();

  const weight =
    account.signers.find((entry) => entry.key === key)?.weight ?? 0;

  if (
    weight === 0 ||
    thresholds.some((name) => weight < account.thresholds[name])
  )
    throw new Error(`The configured key lacks authority over ${address}.`);

  return account;
};

const requireDistinctAccounts = (
  sponsor: OperatingAccountKeys,
  feePayer: OperatingAccountKeys,
) => {
  if (
    sponsor.address === feePayer.address ||
    sponsor.secret === feePayer.secret
  )
    throw new Error(
      "The reserve sponsor and the fee payer need distinct addresses and signing keys.",
    );
};

export const openChannels = async (
  sponsor: OperatingAccountKeys,
  feePayer: OperatingAccountKeys,
  channelSecret: string,
) => {
  requireDistinctAccounts(sponsor, feePayer);

  if ([sponsor.secret, feePayer.secret].includes(channelSecret))
    throw new Error("The channels need a secret no operating account uses.");

  const channels = channelKeypairs(Keypair.fromSecret(channelSecret));

  const opened = await Promise.all(
    channels.map((channel) => isOpenOnTestnet(channel.publicKey())),
  );

  const missing = channels.filter((_, index) => !opened[index]);

  if (missing.length === 0) return 0;

  const opening = new TransactionBuilder(
    await accountSignedBy(sponsor, ["low_threshold", "med_threshold"]),
    { fee: "10000", networkPassphrase },
  );

  for (const channel of missing)
    opening
      .addOperation(
        Operation.beginSponsoringFutureReserves({
          sponsoredId: channel.publicKey(),
        }),
      )
      .addOperation(
        Operation.createAccount({
          destination: channel.publicKey(),
          startingBalance: "0",
        }),
      )
      .addOperation(
        Operation.endSponsoringFutureReserves({ source: channel.publicKey() }),
      );

  const transaction = opening.setTimeout(60).build();

  transaction.sign(Keypair.fromSecret(sponsor.secret), ...missing);

  await horizon.submitTransaction(transaction);

  return missing.length;
};

export class SimulationOffTestnet extends Error {}

export const openSandboxPartner = async (
  sponsor: OperatingAccountKeys,
  feePayer: OperatingAccountKeys,
  channelSecret: string,
  provisionedOn: NetworkSetting = network,
) => {
  if (provisionedOn !== "testnet")
    throw new SimulationOffTestnet(
      "The simulated payout partner opens only on testnet.",
    );

  requireDistinctAccounts(sponsor, feePayer);

  const partner = sandboxPartnerKeypair(Keypair.fromSecret(channelSecret));

  if (await isOpenOnTestnet(partner.publicKey())) return false;

  const [source] = await Promise.all([
    accountSignedBy(feePayer, ["low_threshold"]),
    accountSignedBy(sponsor, ["med_threshold"]),
  ]);

  const opening = new TransactionBuilder(source, {
    fee: "10000",
    networkPassphrase,
  })
    .addOperation(
      Operation.beginSponsoringFutureReserves({
        sponsoredId: partner.publicKey(),
        source: sponsor.address,
      }),
    )
    .addOperation(
      Operation.createAccount({
        destination: partner.publicKey(),
        startingBalance: "0",
        source: sponsor.address,
      }),
    )
    .addOperation(
      Operation.changeTrust({ asset: usdc, source: partner.publicKey() }),
    )
    .addOperation(
      Operation.endSponsoringFutureReserves({ source: partner.publicKey() }),
    )
    .setTimeout(60)
    .build();

  opening.sign(
    Keypair.fromSecret(feePayer.secret),
    Keypair.fromSecret(sponsor.secret),
    partner,
  );

  await horizon.submitTransaction(opening);

  return true;
};
