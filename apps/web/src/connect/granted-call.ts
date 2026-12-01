import { AccountAddress } from "@workspace/wallet";
import * as Schema from "effect/Schema";

import { walletReadScope } from "./consent-terms";

export const GrantedWallet = Schema.Struct({ address: AccountAddress });

export const GrantedCall = Schema.Struct({
  props: GrantedWallet,
  auth: Schema.Struct({
    token: Schema.String,
    audience: Schema.String,
    scope: Schema.Array(Schema.String),
  }),
});

export type GrantedCall = typeof GrantedCall.Type;

export const grantedCallOf = <Context>(context: Context) =>
  Schema.decodeUnknownOption(GrantedCall)(context);

export const readsWallet = (call: GrantedCall) =>
  call.auth.scope.includes(walletReadScope);
