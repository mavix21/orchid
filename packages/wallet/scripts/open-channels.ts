import { openChannels, openSandboxPartner } from "./testnet-funding";

const required = (name: string) => {
  const value = process.env[name];

  if (value === undefined) throw new Error(`Set ${name}.`);

  return value;
};

const reserveSponsor = {
  address: required("RESERVE_SPONSOR_ADDRESS"),
  secret: required("RESERVE_SPONSOR_SECRET"),
};

const feePayer = {
  address: required("FEE_PAYER_ADDRESS"),
  secret: required("FEE_PAYER_SECRET"),
};

console.log(
  `Opened ${await openChannels(reserveSponsor, feePayer.secret)} missing channels.`,
);

console.log(
  (await openSandboxPartner(reserveSponsor, feePayer))
    ? "Opened the sandbox payout partner."
    : "The sandbox payout partner is already open.",
);
