import * as Option from "effect/Option";

import {
  type ProtocolTarget,
  authorizePath,
  consentPath,
  pageAt,
  protocolTargetOf,
} from "./connect-paths";

type ServeApp = (request: Request) => Response | Promise<Response>;

export interface Protocol<Worker, Context> {
  readonly answerProtocol: (
    request: Request,
    target: ProtocolTarget,
    worker: Worker,
    context: Context,
  ) => Promise<Response>;
}

const consentPage = async (answer: Response | Promise<Response>) => {
  const page = await answer;
  const headers = new Headers(page.headers);

  headers.append("content-security-policy", "frame-ancestors 'none'");
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "no-referrer");

  return new Response(page.body, {
    status: page.status,
    statusText: page.statusText,
    headers,
  });
};

export const dispatchingConnect =
  <Worker, Context>(
    serveApp: ServeApp,
    servedOrigins: () => ReadonlyArray<string>,
    loadProtocol: () => Promise<Protocol<Worker, Context>>,
  ) =>
  async (request: Request, worker: Worker, context: Context) => {
    const url = new URL(request.url);
    const page = pageAt(url.pathname);

    if (page === authorizePath)
      return Response.redirect(
        `${url.origin}${consentPath}#${url.search.slice(1)}`,
        303,
      );

    if (page === consentPath) return consentPage(serveApp(request));

    const target = protocolTargetOf(url.pathname);

    if (Option.isNone(target) || !servedOrigins().includes(url.origin))
      return serveApp(request);

    const { answerProtocol } = await loadProtocol();

    return answerProtocol(request, target.value, worker, context);
  };
