interface ImportMetaEnv {
  readonly TSS_SERVER_FN_BASE: string;
}

declare module "virtual:orchid/built-server-fn-ids" {
  export const builtServerFnIds: ReadonlySet<string>;
}
