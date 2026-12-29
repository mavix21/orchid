import { Asset } from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { formatAmount, parseAmount, precisionOf } from "../contract";
import { networkProfile } from "../contract/network-profile";
import type { SwapProvider } from "../server/swap.server";
import { fromStellarAsset, toStellarAsset } from "./assets";
import { draftSwap } from "./swap";

const Paths = Schema.fromJsonString(
  Schema.Struct({
    _embedded: Schema.Struct({
      records: Schema.Array(
        Schema.Struct({
          source_asset_type: Schema.String,
          source_asset_code: Schema.optional(Schema.String),
          source_asset_issuer: Schema.optional(Schema.String),
          source_amount: Schema.String,
          destination_asset_type: Schema.String,
          destination_asset_code: Schema.optional(Schema.String),
          destination_asset_issuer: Schema.optional(Schema.String),
          destination_amount: Schema.String,
          path: Schema.Array(
            Schema.Struct({
              asset_type: Schema.String,
              asset_code: Schema.optional(Schema.String),
              asset_issuer: Schema.optional(Schema.String),
            }),
          ),
        }),
      ),
    }),
  }),
);

const matches = (asset: Asset, type: string, code?: string, issuer?: string) =>
  type === asset.getAssetType() &&
  code === (asset.isNative() ? undefined : asset.code) &&
  issuer === asset.getIssuer();

const intermediate = Option.liftThrowable(
  (hop: (typeof Paths.Type._embedded.records)[number]["path"][number]) => {
    const asset =
      hop.asset_type === "native"
        ? Asset.native()
        : new Asset(hop.asset_code ?? "", hop.asset_issuer);

    if (!matches(asset, hop.asset_type, hop.asset_code, hop.asset_issuer))
      throw new Error("Invalid path asset");

    return fromStellarAsset(asset);
  },
);

export const stellarSwap: SwapProvider = (request) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const sendAsset = yield* Effect.try(() => toStellarAsset(request.source));

    const destAsset = yield* Effect.try(() =>
      toStellarAsset(request.destination),
    );

    const receive = "receive" in request;
    const fixed = receive ? request.receive : request.input;
    const asset = receive ? destAsset : sendAsset;
    const side = receive ? "destination" : "source";
    const endpoint = receive ? "strict-receive" : "strict-send";

    const query = new URLSearchParams({
      [side + "_asset_type"]: asset.getAssetType(),
      [side + "_amount"]: formatAmount(
        fixed,
        precisionOf(receive ? request.destination : request.source),
      ),
      [receive ? "source_assets" : "destination_assets"]: (receive
        ? sendAsset
        : destAsset
      ).toString(),
    });

    if (asset.issuer) {
      query.set(side + "_asset_code", asset.code);
      query.set(side + "_asset_issuer", asset.issuer);
    }

    const { _embedded } = yield* client
      .get(`${networkProfile.stellar.horizonUrl}/paths/${endpoint}?${query}`)
      .pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap((response) => response.text),
        Effect.flatMap(Schema.decodeEffect(Paths)),
      );

    const routes = _embedded.records
      .flatMap((record) => {
        if (
          record.path.length > 5 ||
          !matches(
            sendAsset,
            record.source_asset_type,
            record.source_asset_code,
            record.source_asset_issuer,
          ) ||
          !matches(
            destAsset,
            record.destination_asset_type,
            record.destination_asset_code,
            record.destination_asset_issuer,
          ) ||
          !Option.contains(
            parseAmount(
              receive ? record.destination_amount : record.source_amount,
              precisionOf(receive ? request.destination : request.source),
            ),
            fixed,
          )
        )
          return [];
        const path = Option.all(record.path.map(intermediate));

        const estimate = parseAmount(
          receive ? record.source_amount : record.destination_amount,
          precisionOf(receive ? request.source : request.destination),
        );

        return Option.isSome(path) && Option.isSome(estimate)
          ? [{ path: path.value, estimate: estimate.value }]
          : [];
      })
      .sort((a, b) =>
        Number(receive ? a.estimate - b.estimate : b.estimate - a.estimate),
      );

    const best = routes[0];

    if (!best) return Option.none();

    const { path, estimate } =
      routes.find(
        (route) =>
          route.path.length === 0 &&
          (receive
            ? route.estimate * 1000n <= best.estimate * 1001n
            : route.estimate * 1000n >= best.estimate * 999n),
      ) ?? best;

    return Option.some({
      estimate,
      path,
      build: draftSwap,
    });
  });
