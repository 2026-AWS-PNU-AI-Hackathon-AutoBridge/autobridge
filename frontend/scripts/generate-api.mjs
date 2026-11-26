import { format } from 'prettier';
import fs from 'node:fs';
import path from 'node:path';
import openapiTS, { astToString } from 'openapi-typescript';
const dir = process.env.CONTRACTS_DIR ?? '../docs/contracts';
const ast = await openapiTS(
  new URL('file:///' + path.resolve(dir, 'openapi.public.json').replaceAll('\\', '/')),
);
fs.mkdirSync('src/types', { recursive: true });
fs.writeFileSync(
  'src/types/schema.d.ts',
  await format(astToString(ast), {
    parser: 'typescript',
    singleQuote: true,
    semi: true,
    trailingComma: 'all',
    printWidth: 100,
  }),
);
console.log('Generated src/types/schema.d.ts from ' + dir);
