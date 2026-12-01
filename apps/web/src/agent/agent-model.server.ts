import * as AnthropicClient from "@effect/ai-anthropic/AnthropicClient";
import * as AnthropicLanguageModel from "@effect/ai-anthropic/AnthropicLanguageModel";
import * as OpenAiClient from "@effect/ai-openai-compat/OpenAiClient";
import * as OpenAiLanguageModel from "@effect/ai-openai-compat/OpenAiLanguageModel";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as LanguageModel from "effect/ai/LanguageModel";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { replyTokenLimit } from "./agent-spend.server";

const claudeModel = "claude-opus-5-5";

const aiGatewayUrl = "https://ai-gateway.vercel.sh/v1";

const defaultAiGatewayModel = "openai/gpt-5-mini";

export interface AgentModel {
  readonly name: string;
  readonly layer: Layer.Layer<LanguageModel.LanguageModel>;
}

const claudeModelLayer = (apiKey: Redacted.Redacted) =>
  AnthropicLanguageModel.layer({
    model: claudeModel,
    config: {
      max_tokens: replyTokenLimit,
      output_config: { effort: "medium" },
    },
  }).pipe(
    Layer.provide(AnthropicClient.layer({ apiKey })),
    Layer.provide(FetchHttpClient.layer),
  );

const aiGatewayModelLayer = (apiKey: Redacted.Redacted, model: string) =>
  OpenAiLanguageModel.layer({
    model,
    config: { max_output_tokens: replyTokenLimit, strictJsonSchema: false },
  }).pipe(
    Layer.provide(OpenAiClient.layer({ apiKey, apiUrl: aiGatewayUrl })),
    Layer.provide(FetchHttpClient.layer),
  );

const nonEmptyValue = (name: string) =>
  Config.option(Config.String(name)).pipe(
    Config.map(Option.filter((key) => key.length > 0)),
  );

class ModelProviderMissing extends Schema.TaggedError<ModelProviderMissing>()(
  "ModelProviderMissing",
  {},
) {}

export const agentModel = Effect.gen(function* () {
  const gatewayKey = yield* nonEmptyValue("AI_GATEWAY_API_KEY");

  if (Option.isSome(gatewayKey)) {
    const model = Option.getOrElse(
      yield* nonEmptyValue("AI_GATEWAY_MODEL"),
      () => defaultAiGatewayModel,
    );

    return {
      name: model,
      layer: aiGatewayModelLayer(Redacted.make(gatewayKey.value), model),
    } satisfies AgentModel;
  }

  const anthropicKey = yield* nonEmptyValue("ANTHROPIC_API_KEY");

  if (Option.isSome(anthropicKey))
    return {
      name: `anthropic/${claudeModel}`,
      layer: claudeModelLayer(Redacted.make(anthropicKey.value)),
    } satisfies AgentModel;

  yield* Effect.logError(
    "No assistant model provider: set AI_GATEWAY_API_KEY or ANTHROPIC_API_KEY",
  );

  return yield* new ModelProviderMissing();
});

export const agentModelLayer = Layer.unwrap(
  Effect.map(agentModel, ({ layer }) => layer),
);
