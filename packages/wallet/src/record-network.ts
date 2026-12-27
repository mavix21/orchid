import type { Asset } from "./contract";
import { stellarRecordNetwork } from "./stellar/record-network";

export interface AssetColumns {
  readonly code: string;
  readonly issuer: string | null;
}

export interface TrustlineColumns extends AssetColumns {
  readonly issuer: string;
}

export interface RecordNetwork {
  readonly network: string;
  readonly assetColumns: (asset: Asset) => AssetColumns;
  readonly trustlineColumns: (asset: Asset) => TrustlineColumns;
  readonly assetFromColumns: (columns: AssetColumns) => Asset;
}

const recordNetwork: RecordNetwork = stellarRecordNetwork;

export const { network, assetColumns, trustlineColumns, assetFromColumns } =
  recordNetwork;
