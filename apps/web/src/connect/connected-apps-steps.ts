import * as Schema from "effect/Schema";

export const ConnectedAppId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(256),
).pipe(Schema.brand("ConnectedAppId"));

export type ConnectedAppId = typeof ConnectedAppId.Type;

export const ConnectedAppsCursor = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(2048),
).pipe(Schema.brand("ConnectedAppsCursor"));

export type ConnectedAppsCursor = typeof ConnectedAppsCursor.Type;

export class ConnectedApp extends Schema.Class<ConnectedApp>("ConnectedApp")({
  id: ConnectedAppId,
  name: Schema.String,
  domain: Schema.OptionFromNullOr(Schema.String),
  connectedAt: Schema.Int,
}) {}

export class ConnectedAppPage extends Schema.TaggedClass<ConnectedAppPage>()(
  "ConnectedAppPage",
  {
    apps: Schema.Array(ConnectedApp),
    next: Schema.OptionFromNullOr(ConnectedAppsCursor),
  },
) {}

export class AppDisconnected extends Schema.TaggedClass<AppDisconnected>()(
  "AppDisconnected",
  {},
) {}
