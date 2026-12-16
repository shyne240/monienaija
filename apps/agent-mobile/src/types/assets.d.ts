/**
 * Typed module declarations for image assets.
 *
 * These exist so `src/` can use ordinary ES `import` statements for bundled artwork instead of
 * `require()`. `require()` is a CommonJS call: it bypasses the type system entirely, which is why
 * `@typescript-eslint/no-unsafe-assignment` and `no-require-imports` both fire on it. Declaring the
 * asset modules as returning a typed image source lets the bundler's own resolution be described
 * accurately to TypeScript, so the lint rules can stay at full strength rather than being relaxed
 * or disabled for these files.
 *
 * Both the Metro bundler and the Jest asset transformer (jest-expo) resolve these by file extension,
 * not by import syntax, so `import` and `require()` behave identically at build and test time. The
 * switch changes only the type surface, not the shipped bytes or the resolved asset.
 */
declare module '*.gif' {
  import type { ImageSourcePropType } from 'react-native';
  const asset: ImageSourcePropType;
  export default asset;
}

declare module '*.png' {
  import type { ImageSourcePropType } from 'react-native';
  const asset: ImageSourcePropType;
  export default asset;
}

declare module '*.jpg' {
  import type { ImageSourcePropType } from 'react-native';
  const asset: ImageSourcePropType;
  export default asset;
}

declare module '*.svg' {
  import type { ImageSourcePropType } from 'react-native';
  const asset: ImageSourcePropType;
  export default asset;
}
