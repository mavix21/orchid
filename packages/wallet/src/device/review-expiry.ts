import * as DateTime from "effect/DateTime";
import type { SigningRequest } from "../contract";
import { approvalMargin } from "../policy";

export const currentUntil = ({
  draft,
}: {
  readonly draft: { readonly request: SigningRequest };
}) => DateTime.toEpochMillis(draft.request.expiresAt) - approvalMargin * 1000;
