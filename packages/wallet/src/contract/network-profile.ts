import * as Option from "effect/Option";

export type NetworkSetting = "testnet" | "mainnet";

export interface StellarProfile {
  readonly passphrase: string;
  readonly rpcUrl: Option.Option<string>;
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
  readonly usdc: string;
  readonly tokenMessenger: string;
  readonly messageTransmitter: string;
  readonly tokenMinter: string;
  readonly vault: string;
  readonly delegationImplementation: Option.Option<string>;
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
        rpcUrl: Option.some("https://soroban-testnet.stellar.org"),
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
          usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
          tokenMessenger: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
          messageTransmitter: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
          tokenMinter: "0xb43db544E2c27092c107639Ad201b3dEfAbcF192",
          vault: "0x55667a441fa5DF209167B9738fB04F78BAa94c21",
          delegationImplementation: Option.none(),
        },
        circleUrl: "https://iris-api-sandbox.circle.com",
      },
    },
    mainnet: {
      setting: "mainnet",
      stellar: {
        passphrase: "Public Global Stellar Network ; September 2015",
        rpcUrl: Option.none(),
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
          usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          tokenMessenger: "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d",
          messageTransmitter: "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64",
          tokenMinter: "0xfd78EE919681417d192449715b2594ab58f5D002",
          vault: "0x050cE30b927Da55177A4914EC73480238BAD56f0",
          delegationImplementation: Option.none(),
        },
        circleUrl: "https://iris-api.circle.com",
      },
    },
  };

export const networkSetting: NetworkSetting = "testnet";

export const networkProfile = networkProfiles[networkSetting];
