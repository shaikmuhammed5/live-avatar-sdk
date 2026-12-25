/// <reference types="vite/client" />

/** packages/avatars served by the dev server; empty in a build. Injected by vite.config.ts. */
declare const __DEV_AVATAR_BASE__: string;

interface ImportMetaEnv {
  readonly VITE_AVATAR_BASE?: string;
}
