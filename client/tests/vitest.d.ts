import type { TestingLibraryMatchers } from '../../node_modules/@testing-library/jest-dom/types/matchers';

// Type augmentation for vitest 2 (jest-dom's own vitest typings target a newer vitest). Matchers are registered in setup.ts.
declare module '@vitest/expect' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-empty-object-type
  interface Assertion<T = any> extends TestingLibraryMatchers<unknown, void> {}
}
