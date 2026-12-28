import type * as Option from "effect/Option";
import type { AccountAddress, Amount, Asset } from "../contract";

export interface Line {
  readonly asset: Asset;
  readonly balance: Amount;

  readonly spendable: Amount;
  readonly capacity: Amount;
  readonly authorized: boolean;
  readonly clawbackEnabled: boolean;

  readonly sponsored: boolean;
}

export interface Holdings {
  readonly sequence: string;
  readonly nativeCapacity: Amount;
  readonly nativeTotal: Amount;
  readonly reserveSponsor: Option.Option<AccountAddress>;

  readonly native: Amount;
  readonly trustlineSlotsUsed: number;

  readonly lines: ReadonlyArray<Line>;
}

export interface Issuer {
  readonly authRequired: boolean;
}
