#!/usr/bin/env node
/**
 * Generates `src/types/api.generated.ts` from the API's OpenAPI document.
 *
 *   npm run api:types                       # reads ../cctv-api/openapi/openapi.yaml
 *   npm run api:types -- path/to/spec.yaml  # or any other file / URL
 *
 * The hand-written `src/types/api.ts` stays the import target for application code; use the
 * generated file to check it against the real contract at integration time.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const input = process.argv[2] ?? path.join('..', 'cctv-api', 'openapi', 'openapi.yaml');
const output = path.join('src', 'types', 'api.generated.ts');
const isUrl = /^https?:\/\//i.test(input);
const inputPath = isUrl ? input : path.resolve(root, input);

if (!isUrl && !existsSync(inputPath)) {
  console.error(
    [
      `[api:types] OpenAPI document not found: ${inputPath}`,
      '',
      'The API publishes its contract at cctv-api/openapi/openapi.yaml once its modules exist.',
      'Check out cctv-api next to this repository (or pass a path/URL explicitly):',
      '  npm run api:types -- ../cctv-api/openapi/openapi.yaml',
      '',
      'Until then, src/types/api.ts (written from cctv-api/docs/API-CONTRACT.md) is the source of truth.',
    ].join('\n'),
  );
  process.exit(1);
}

const cli = path.join(root, 'node_modules', 'openapi-typescript', 'bin', 'cli.js');
if (!existsSync(cli)) {
  console.error('[api:types] openapi-typescript is not installed. Run `npm ci` first.');
  process.exit(1);
}

const result = spawnSync(process.execPath, [cli, inputPath, '--output', output], {
  cwd: root,
  stdio: 'inherit',
});
if (result.status !== 0) {
  console.error('[api:types] Generation failed.');
  process.exit(result.status ?? 1);
}
console.log(`[api:types] Wrote ${output}`);
