import {
  openChannels,
  openSandboxPartner,
  publicAddress,
} from "./testnet-funding";

const required = (name: string) => {
  const value = process.env[name];

  if (value === undefined) throw new Error(`Set ${name}.`);

  return value;
};

const requiredAddress = (name: string) => publicAddress(name, required(name));

const reserveSponsor = {
  address: requiredAddress("RESERVE_SPONSOR_ADDRESS"),
  secret: required("RESERVE_SPONSOR_SECRET"),
};

const feePayer = {
  address: requiredAddress("FEE_PAYER_ADDRESS"),
  secret: required("FEE_PAYER_SECRET"),
};

const channelSecret = required("CHANNEL_SECRET");

console.log(
  `Opened ${await openChannels(reserveSponsor, feePayer, channelSecret)} missing channels.`,
);

console.log(
  (await openSandboxPartner(reserveSponsor, feePayer, channelSecret))
    ? "Opened the sandbox payout partner."
    : "The sandbox payout partner is already open.",
);
