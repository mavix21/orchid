import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie, getRequest } from "@tanstack/react-start/server";
import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";

import { getLocale } from "@/paraglide/runtime";

const timeZoneCookie = "orchid-time-zone";

export const formattingLocale = () =>
  Match.value(getLocale()).pipe(
    Match.when("es", () => "es-PE"),
    Match.when("en", () => "en-US"),
    Match.exhaustive,
  );

let renderedTimeZone = Option.none<DateTime.TimeZone.Named>();

let renderedAt = Option.none<DateTime.Utc>();

const requestMoments = new WeakMap<Request, DateTime.Utc>();

export const holdRenderedView = (zone: string, at: number) => {
  renderedTimeZone = DateTime.zoneMakeNamed(zone);
  renderedAt = Option.some(DateTime.makeUnsafe(at));
};

export const releaseRenderedView = () => {
  renderedTimeZone = Option.none();
  renderedAt = Option.none();
};

export const viewerNow = createIsomorphicFn()
  .server(() => {
    const request = getRequest();
    const moment = requestMoments.get(request) ?? DateTime.nowUnsafe();

    requestMoments.set(request, moment);

    return moment;
  })
  .client(() => Option.getOrElse(renderedAt, DateTime.nowUnsafe));

export const viewerTimeZone = createIsomorphicFn()
  .server(() =>
    Option.flatMap(
      Option.fromNullishOr(getCookie(timeZoneCookie)),
      DateTime.zoneMakeNamed,
    ),
  )
  .client(() =>
    Option.orElse(renderedTimeZone, () =>
      Option.some(DateTime.zoneMakeLocal()),
    ),
  );

export const formattingTimeZone = () =>
  Option.getOrElse(
    Option.map(viewerTimeZone(), (zone) => zone.id),
    () => "UTC",
  );

export const dayAndTime = (at: Date, withSeconds = false) =>
  at.toLocaleString(formattingLocale(), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    second: withSeconds ? "2-digit" : undefined,
    hourCycle: "h23",
    timeZone: formattingTimeZone(),
  });

export const inViewerTimeZone = (at: DateTime.Utc) =>
  DateTime.makeZonedUnsafe(at, { timeZone: formattingTimeZone() });

export const rememberViewerTimeZone = createIsomorphicFn().client(() => {
  document.cookie = `${timeZoneCookie}=${encodeURIComponent(DateTime.zoneMakeLocal().id)}; Path=/; Max-Age=31536000; SameSite=Lax`;
});
