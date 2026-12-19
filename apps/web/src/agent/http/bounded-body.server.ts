import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const declaredSize = (request: Request) =>
  Number(request.headers.get("content-length") ?? 0);

class BodyTooLarge extends Error {}

const inflateWithin = (
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  limit: number,
) => {
  let received = 0;

  const bounded = new TransformStream<Uint8Array<ArrayBuffer>, BufferSource>({
    transform(chunk, controller) {
      received += chunk.byteLength;

      if (received > limit) throw new BodyTooLarge();

      controller.enqueue(chunk);
    },
  });

  return body.pipeThrough(bounded).pipeThrough(new DecompressionStream("gzip"));
};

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
  options?: { allowGzip: boolean },
) {
  if (request.body === null) return yield* Effect.fail(400);

  if (declaredSize(request) > limit) return yield* Effect.fail(413);

  const body =
    options?.allowGzip && request.headers.get("content-encoding") === "gzip"
      ? inflateWithin(request.body, limit)
      : request.body;

  const text = yield* Effect.tryPromise({
    try: () => readWithin(body, limit),
    catch: (cause): 400 | 413 => (cause instanceof BodyTooLarge ? 413 : 400),
  });

  if (Option.isNone(text)) return yield* Effect.fail(413);

  return text.value;
});
