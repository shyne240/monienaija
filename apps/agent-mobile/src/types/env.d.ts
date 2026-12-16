/**
 * Typed environment surface for the Expo build.
 *
 * `process.env` is `any`-shaped at the Expo boundary unless the variables the app reads are
 * declared, which is why `resolveApiBaseUrl(...)` tripped `no-unsafe-argument`: an untyped value was
 * flowing into a `string | undefined` parameter.
 *
 * Declaring only the two variables this app actually reads keeps the surface honest — a typo in a
 * variable name becomes a compile error instead of silently reading `undefined` and falling back to
 * the development endpoint. The rules stay at full strength; nothing is disabled.
 *
 * `EXPO_PUBLIC_*` variables are inlined by the Expo/Metro bundler at build time, so these are
 * compile-time constants in a release bundle, never a runtime lookup of a mutable global.
 */
declare namespace NodeJS {
  interface ProcessEnv {
    /** Absolute API base URL. Empty/unset in a production build means "refuse to issue requests". */
    readonly EXPO_PUBLIC_API_URL?: string;
    /** Build mode. `production` disables the emulator loopback fallback. */
    readonly NODE_ENV?: 'development' | 'test' | 'production' | (string & {});
  }
}
