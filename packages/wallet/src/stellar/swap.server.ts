import {
  Account,
  Asset,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import {
  formatAmount,
  parseAmount,
  precisionOf,
  UnsignedEnvelope,
} from "../contract";
import { networkProfile } from "../contract/network-profile";
import type { SwapProvider } from "../server/swap.server";
import { toStellarAsset } from "./assets";
import { baseFee, networkPassphrase } from "./network";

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

    return asset;
  },
);

export const stellarSwap: SwapProvider = (request) =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const sendAsset = yield* Effect.try(() => toStellarAsset(request.source));

    const destAsset = yield* Effect.try(() =>
      toStellarAsset(request.destination),
    );

    const sendAmount = formatAmount(request.input, precisionOf(request.source));

    const query = new URLSearchParams({
      source_asset_type: sendAsset.getAssetType(),
      source_amount: sendAmount,
      destination_assets: destAsset.toString(),
    });

    if (sendAsset.issuer) {
      query.set("source_asset_code", sendAsset.code);
      query.set("source_asset_issuer", sendAsset.issuer);
    }

    const { _embedded } = yield* client
      .get(`${networkProfile.stellar.horizonUrl}/paths/strict-send?${query}`)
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
            parseAmount(record.source_amount, precisionOf(request.source)),
            request.input,
          )
        )
          return [];
        const path = Option.all(record.path.map(intermediate));

        const output = parseAmount(
          record.destination_amount,
          precisionOf(request.destination),
        );

        return Option.isSome(path) && Option.isSome(output)
          ? [{ path: path.value, netOutput: output.value }]
          : [];
      })
      .sort((a, b) =>
        a.netOutput < b.netOutput ? 1 : a.netOutput > b.netOutput ? -1 : 0,
      );

    const best = routes[0];

    if (!best) return Option.none();

    const { path, netOutput } =
      routes.find(
        (route) =>
          route.path.length === 0 &&
          route.netOutput * 1000n >= best.netOutput * 999n,
      ) ?? best;

    return Option.some({
      netOutput,
      build: ({ wallet, minimum, expiresAt }, currentSequence) =>
        UnsignedEnvelope.make(
          new TransactionBuilder(new Account(wallet, currentSequence), {
            fee: baseFee,
            networkPassphrase,
          })
            .addOperation(
              Operation.pathPaymentStrictSend({
                sendAsset,
                sendAmount,
                destination: wallet,
                destAsset,
                destMin: formatAmount(
                  minimum,
                  precisionOf(request.destination),
                ),
                path,
              }),
            )
            .setTimebounds(0, expiresAt)
            .build()
            .toXDR(),
        ),
    });
  });
