import * as Schema from "effect/Schema";

export const ConnectedAppId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(256),
).pipe(Schema.brand("ConnectedAppId"));

export type ConnectedAppId = typeof ConnectedAppId.Type;

export class ConnectedApp extends Schema.Class<ConnectedApp>("ConnectedApp")({
  id: ConnectedAppId,
  name: Schema.String,
  domain: Schema.OptionFromNullOr(Schema.String),
  connectedAt: Schema.Int,
}) {}

export class ConnectedAppList extends Schema.TaggedClass<ConnectedAppList>()(
  "ConnectedAppList",
  { apps: Schema.Array(ConnectedApp) },
) {}

export class AppDisconnected extends Schema.TaggedClass<AppDisconnected>()(
  "AppDisconnected",
  {},
) {}
