import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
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

export const holdRenderedTimeZone = (zone: string) => {
  renderedTimeZone = DateTime.zoneMakeNamed(zone);
};

export const releaseRenderedTimeZone = () => {
  renderedTimeZone = Option.none();
};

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

export const inViewerTimeZone = (at: DateTime.Utc) =>
  DateTime.makeZonedUnsafe(at, { timeZone: formattingTimeZone() });

export const rememberViewerTimeZone = createIsomorphicFn().client(() => {
  document.cookie = `${timeZoneCookie}=${encodeURIComponent(DateTime.zoneMakeLocal().id)}; Path=/; Max-Age=31536000; SameSite=Lax`;
});
