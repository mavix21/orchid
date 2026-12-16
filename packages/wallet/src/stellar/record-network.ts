import type { RecordNetwork } from "../record-network";
import { issuedAsset, trustlineColumns } from "./assets";
import { network } from "./network";

export const stellarRecordNetwork: RecordNetwork = {
  network,
  assetColumns: trustlineColumns,
  assetFromColumns: ({ code, issuer }) => issuedAsset(code, issuer),
};
