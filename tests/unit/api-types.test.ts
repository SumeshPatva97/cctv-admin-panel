import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * `api.generated.ts` must be generated from the API's current OpenAPI document.
 *
 * The check needs cctv-api checked out next to this repository (the layout every developer
 * has). Where it is not — the web repository's own CI job — the test is skipped; there the
 * generated file can only be as stale as it was committed.
 */
const generatedFile = path.resolve('src/types/api.generated.ts');
const openApiDocument = path.resolve('..', 'cctv-api', 'openapi', 'openapi.yaml');

describe('generated API types', () => {
  it('record which OpenAPI document they were generated from', () => {
    expect(readFileSync(generatedFile, 'utf8')).toMatch(/^ \* source-sha256: [0-9a-f]{64}$/m);
  });

  it.skipIf(!existsSync(openApiDocument))('are up to date with cctv-api/openapi/openapi.yaml', () => {
    const recorded = /source-sha256: ([0-9a-f]{64})/.exec(readFileSync(generatedFile, 'utf8'))?.[1];
    const actual = createHash('sha256')
      .update(readFileSync(openApiDocument, 'utf8').replace(/\r\n/g, '\n'))
      .digest('hex');
    expect(
      recorded,
      'src/types/api.generated.ts is stale: run `npm run api:types`, fix the TypeScript errors and commit',
    ).toBe(actual);
  });
});
