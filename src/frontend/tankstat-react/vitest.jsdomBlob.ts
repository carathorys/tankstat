import { registerHooks } from 'node:module'

/**
 * Loaded into every test worker before Vitest sets jsdom up (`execArgv` in vitest.config.ts). jsdom 31.3 moved the helper Vitest reads
 * the bytes of a Blob with to another file, and Vitest 5.1 only looks in the old one: without this every upload in a test fails with
 * "Vitest cannot read the bytes of a jsdom Blob". Remove it, and its `execArgv`, once Vitest is at a release with
 * https://github.com/vitest-dev/vitest/pull/12353 (it looks in the new file first, so until then this does no harm).
 */
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    nextResolve(specifier === 'jsdom/lib/generated/idl/utils.js' ? 'jsdom/lib/generated/idl/webidl2js-api.js' : specifier, context),
})
