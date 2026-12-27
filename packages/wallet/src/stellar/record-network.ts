import { nativeAsset } from "../contract";
import type { RecordNetwork } from "../record-network";
import { assetColumns, issuedAsset, trustlineColumns } from "./assets";
import { network } from "./network";

export const stellarRecordNetwork: RecordNetwork = {
  network,
  assetColumns,
  trustlineColumns,
  assetFromColumns: ({ code, issuer }) =>
    issuer === null ? nativeAsset : issuedAsset(code, issuer),
};
