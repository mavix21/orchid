import * as Option from "effect/Option";
import { EvmAddress } from "./savings";

export type NetworkSetting = "testnet" | "mainnet";

export interface StellarProfile {
  readonly passphrase: string;
  readonly rpcUrl: string;
  readonly horizonUrl: string;
  readonly usdcIssuer: string;
}

export interface StellarRouteProfile {
  readonly domain: number;
  readonly tokenMessengerMinter: string;
  readonly messageTransmitter: string;
  readonly forwarder: string;
}

export interface BaseRouteProfile {
  readonly chainId: number;
  readonly rpcUrl: string;
  readonly domain: number;
  readonly usdc: EvmAddress;
  readonly tokenMessenger: EvmAddress;
  readonly messageTransmitter: EvmAddress;
  readonly tokenMinter: EvmAddress;
  readonly vault: EvmAddress;
  readonly delegationImplementation: Option.Option<EvmAddress>;
}

export interface YieldRouteProfile {
  readonly enabled: boolean;
  readonly stellar: StellarRouteProfile;
  readonly base: BaseRouteProfile;
  readonly circleUrl: string;
}

export interface NetworkProfile {
  readonly setting: NetworkSetting;
  readonly stellar: StellarProfile;
  readonly yieldRoute: YieldRouteProfile;
}

export const networkProfiles: Readonly<Record<NetworkSetting, NetworkProfile>> =
  {
    testnet: {
      setting: "testnet",
      stellar: {
        passphrase: "Test SDF Network ; September 2015",
        rpcUrl: "https://soroban-testnet.stellar.org",
        horizonUrl: "https://horizon-testnet.stellar.org",
        usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      },
      yieldRoute: {
        enabled: true,
        stellar: {
          domain: 27,
          tokenMessengerMinter:
            "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP",
          messageTransmitter:
            "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY",
          forwarder: "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ",
        },
        base: {
          chainId: 84_532,
          rpcUrl: "https://sepolia.base.org",
          domain: 6,
          usdc: EvmAddress.make("0x036CbD53842c5426634e7929541eC2318f3dCF7e"),
          tokenMessenger: EvmAddress.make(
            "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
          ),
          messageTransmitter: EvmAddress.make(
            "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
          ),
          tokenMinter: EvmAddress.make(
            "0xb43db544E2c27092c107639Ad201b3dEfAbcF192",
          ),
          vault: EvmAddress.make("0x55667a441fa5DF209167B9738fB04F78BAa94c21"),
          delegationImplementation: Option.some(
            EvmAddress.make("0x9bF71B15D392056B2CA9F569978Fb495516632d4"),
          ),
        },
        circleUrl: "https://iris-api-sandbox.circle.com",
      },
    },
    mainnet: {
      setting: "mainnet",
      stellar: {
        passphrase: "Public Global Stellar Network ; September 2015",
        rpcUrl: "https://mainnet.sorobanrpc.com",
        horizonUrl: "https://horizon.stellar.org",
        usdcIssuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
      },
      yieldRoute: {
        enabled: false,
        stellar: {
          domain: 27,
          tokenMessengerMinter:
            "CAE2G5Z77UP7GYPYGFOWFGW7C7J6I4YP2AFGSADRKQY62SYUFLPNFTXL",
          messageTransmitter:
            "CACMENFFJPJMSDAJQLX4R7K3SFZIW2LJSE3R2UMLGSWHFHS353FVXAZV",
          forwarder: "CBZL2IH7F6BIDAA3WBNXYKIXSATJGMSW7K5P5MJ6STX5RXN47TZJDF5T",
        },
        base: {
          chainId: 8453,
          rpcUrl: "https://mainnet.base.org",
          domain: 6,
          usdc: EvmAddress.make("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"),
          tokenMessenger: EvmAddress.make(
            "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d",
          ),
          messageTransmitter: EvmAddress.make(
            "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
          ),
          tokenMinter: EvmAddress.make(
            "0xfd78EE919681417d192449715b2594ab58f5D002",
          ),
          vault: EvmAddress.make("0x050cE30b927Da55177A4914EC73480238BAD56f0"),
          delegationImplementation: Option.none(),
        },
        circleUrl: "https://iris-api.circle.com",
      },
    },
  };

export const networkSetting: NetworkSetting = "testnet";

export const networkProfile = networkProfiles[networkSetting];
