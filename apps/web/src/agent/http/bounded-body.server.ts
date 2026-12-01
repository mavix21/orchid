import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const declaredSize = (request: Request) =>
  Number(request.headers.get("content-length") ?? 0);

const readWithin = async (body: ReadableStream<Uint8Array>, limit: number) => {
  const reader = body.getReader();
  const decoder = new TextDecoder();

  let text = "";
  let read = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) return Option.some(text + decoder.decode());

    read += value.byteLength;

    if (read > limit) {
      await reader.cancel();

      return Option.none<string>();
    }

    text += decoder.decode(value, { stream: true });
  }
};

export const bodyWithin = Effect.fn("BoundedBody.bodyWithin")(function* (
  request: Request,
  limit: number,
) {
  if (request.body === null) return yield* Effect.fail(400);

  if (declaredSize(request) > limit) return yield* Effect.fail(413);

  const body = request.body;

  const text = yield* Effect.tryPromise(() => readWithin(body, limit)).pipe(
    Effect.mapError(() => 400),
  );

  if (Option.isNone(text)) return yield* Effect.fail(413);

  return text.value;
});
