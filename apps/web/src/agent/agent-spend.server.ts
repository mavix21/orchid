import type * as Response from "effect/ai/Response";
import { turnByteLimit } from "./agent-turn";

export const roundLimit = 4;

export const replyTokenLimit = 4096;

const promptOverheadTokens = 65_536;

const roundInputTokenCeiling = turnByteLimit + promptOverheadTokens;

const microdollarsPerInputToken = 4;

const microdollarsPerCacheWriteSurcharge = 1;

const microdollarsPerOutputToken = 20;

export const roundSpendCeiling =
  roundInputTokenCeiling * microdollarsPerInputToken +
  replyTokenLimit * microdollarsPerOutputToken;

export const turnSpendCeiling = roundLimit * roundSpendCeiling;

export const dailySpendMicrodollars = 25_000_000;

export const roundSpendOf = ({ inputTokens, outputTokens }: Response.Usage) =>
  inputTokens.total === undefined || outputTokens.total === undefined
    ? roundSpendCeiling
    : inputTokens.total * microdollarsPerInputToken +
      (inputTokens.cacheWrite ?? 0) * microdollarsPerCacheWriteSurcharge +
      outputTokens.total * microdollarsPerOutputToken;
