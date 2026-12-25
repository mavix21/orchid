import {
  type SQL,
  and,
  getColumnTable,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import * as DateTime from "effect/DateTime";
import { sweepBatchSize, sweepStuckAge } from "../policy";

export const notCheckedSince = (
  checkedAt: PgColumn,
  runStartedAt: DateTime.Utc,
): SQL | undefined =>
  or(isNull(checkedAt), lt(checkedAt, DateTime.toDateUtc(runStartedAt)));

export const stuckSince = (now: DateTime.Utc) =>
  DateTime.toDateUtc(DateTime.subtract(now, { seconds: sweepStuckAge }));

export const nextToCheck = (
  matching: SQL | undefined,
  key: PgColumn,
  checkedAt: PgColumn,
  ...tiebreak: ReadonlyArray<PgColumn>
): SQL | undefined =>
  and(
    matching,
    sql`${key} in (select ${key} from ${getColumnTable(key)} where ${matching} order by ${sql.join([sql`${checkedAt} asc nulls first`, ...tiebreak, key], sql`, `)} limit ${sweepBatchSize})`,
  );
