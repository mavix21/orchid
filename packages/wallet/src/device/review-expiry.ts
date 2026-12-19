import * as DateTime from "effect/DateTime";
import { approvalMargin } from "../policy";
import type { LinkReceiveReview, OpeningReview } from "./outcomes";

export const currentUntil = (shown: OpeningReview | LinkReceiveReview) =>
  DateTime.toEpochMillis(shown.draft.request.expiresAt) - approvalMargin * 1000;
