import { env } from "cloudflare:workers";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Layer from "effect/Layer";
import { turnGateLayer } from "./agent-session.server";
import { answeringWith } from "./agent.server";
import { agentModelLayer } from "./agent-model.server";

const workerModelLayer = agentModelLayer.pipe(
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(env))),
);

export const answerAgent = answeringWith(workerModelLayer, turnGateLayer);
