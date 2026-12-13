interface ImportMetaEnv {
  readonly ZAOVRA_CHANNEL: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module "virtual:zaovra-server" {
  export type Listener = import("../../../zaovra/src/server/listener").Listener
  export const Server: {
    listen(options: import("../../../zaovra/src/server/listener").BindOptions): Promise<Listener>
  }
}
