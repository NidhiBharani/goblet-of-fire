/**
 * Writes the TypeScript package and the Pydantic models from schema/contracts.schema.json.
 * With --check it writes nothing, and fails when a file differs from what it would write.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { compile, type JSONSchema } from 'json-schema-to-typescript';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const schemaFile = `${repo}packages/contracts/schema/contracts.schema.json`;
const NOTICE = 'Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.';

interface Definition extends JSONSchema {
  properties?: Record<string, JSONSchema>;
  /** The names of an integer enum's values, in their order. */
  'x-enum-varnames'?: string[];
}

interface Source {
  /** The contracts themselves. The other definitions are their parts. */
  anyOf: { $ref: string }[];
  $defs: Record<string, Definition>;
}

const ajv = new Ajv2020();

/** What this script itself reads from the schema. The generators check the rest. */
const isSource = ajv.compile<Source>({
  type: 'object',
  required: ['anyOf', '$defs'],
  properties: {
    anyOf: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['$ref'],
        properties: { $ref: { type: 'string', pattern: '^#/[$]defs/[A-Za-z]+$' } },
      },
    },
    $defs: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        properties: {
          properties: { type: 'object', additionalProperties: { type: 'object' } },
          enum: { type: 'array' },
          'x-enum-varnames': { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
});

function readSource(): Source {
  const value: unknown = JSON.parse(readFileSync(schemaFile, 'utf8'));
  if (isSource(value)) return value;
  throw new Error(`Cannot read contracts.schema.json: ${ajv.errorsText(isSource.errors)}`);
}

const source = readSource();
const contracts = source.anyOf.map(({ $ref }) => $ref.replace('#/$defs/', ''));

/**
 * An optional field is read differently in the two languages: Pydantic would accept a null that
 * JSON Schema refuses. So every field is required, and one that can be empty says so with null.
 */
function requireClosedObjects(): void {
  for (const [name, { properties, required, additionalProperties }] of Object.entries(
    source.$defs,
  )) {
    if (!properties) continue;
    const fields = Object.keys(properties);
    const optional = fields.filter(
      (field) => !Array.isArray(required) || !required.includes(field),
    );
    if (optional.length > 0) throw new Error(`${name}: not required: ${optional.join(', ')}`);
    if (additionalProperties !== false) throw new Error(`${name}: must refuse unknown fields`);
  }
}

/** The enums whose values have names, such as the exit codes. */
const namedEnums = Object.entries(source.$defs).flatMap(([name, definition]) => {
  const names = definition['x-enum-varnames'];
  if (!names) return [];
  const values = definition.enum ?? [];
  if (names.length !== values.length) throw new Error(`${name}: every value needs one name`);
  const members = names.map((member, index) => {
    const value = values[index];
    if (typeof value !== 'number') throw new Error(`${name}: ${member} is not a number`);
    return `${member}: ${String(value)}`;
  });
  return [{ name, members }];
});

function javaScript(): string {
  return `// ${NOTICE}
import { Ajv2020 } from 'ajv/dist/2020.js';
import schema from '../schema/contracts.schema.json' with { type: 'json' };

const ajv = new Ajv2020({
  allErrors: true,
  allowUnionTypes: true,
  discriminator: true,
  keywords: ['tsType', 'x-enum-varnames'],
});
ajv.addSchema(schema, 'contracts');

export class ContractError extends Error {
  name = 'ContractError';
}

/** Names each field at fault, never its value: a refused trial spec must not print its token. */
function describe({ instancePath, message, params }) {
  const field = params.additionalProperty ?? params.missingProperty ?? params.tag;
  return \`\${instancePath}\${field ? \`/\${field}\` : ''}: \${message}\`;
}

function parser(name) {
  const validate = ajv.compile({ $ref: \`contracts#/$defs/\${name}\` });
  return (value) => {
    if (validate(value)) return value;
    throw new ContractError(\`Not a valid \${name}. \${validate.errors.map(describe).join('; ')}\`);
  };
}

${namedEnums.map(({ name, members }) => `export const ${name} = Object.freeze({ ${members.join(', ')} });`).join('\n')}
${contracts.map((name) => `export const parse${name} = parser('${name}');`).join('\n')}
`;
}

async function declarations(): Promise<string> {
  const types = await compile(source, 'Contracts', {
    additionalProperties: false,
    bannerComment: '',
    cwd: repo,
    ignoreMinAndMaxItems: true,
    unreachableDefinitions: true,
  });
  const parsers = contracts.map(
    (name) => `/** Returns the value, or throws a ContractError that names each field at fault. */
export declare function parse${name}(value: unknown): ${name};`,
  );
  return `// ${NOTICE}
${types}
${namedEnums.map(({ name, members }) => `export declare const ${name}: { ${members.map((member) => `readonly ${member}`).join('; ')} };`).join('\n')}
export declare class ContractError extends Error {}
${parsers.join('\n')}
`;
}

function python(): string {
  const options = [
    ['--input', schemaFile],
    ['--input-file-type', 'jsonschema'],
    ['--output-model-type', 'pydantic_v2.BaseModel'],
    ['--target-python-version', '3.14'],
    ['--base-class', 'contracts.base.Contract'],
    ['--custom-file-header', `# ${NOTICE}`],
    ['--enum-field-as-literal', 'all'],
    [
      '--enum-field-as-literal-map',
      JSON.stringify(Object.fromEntries(namedEnums.map(({ name }) => [name, 'enum']))),
    ],
    ['--formatters', 'ruff-format'],
    '--collapse-root-models',
    '--skip-root-model',
    '--strict-nullable',
    '--use-annotated',
    '--use-field-description',
    '--use-schema-description',
  ];
  return execFileSync(
    'uv',
    ['run', '--directory', `${repo}python`, 'datamodel-codegen', ...options.flat()],
    { encoding: 'utf8' },
  );
}

function read(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

requireClosedObjects();

const outputs = {
  [`${repo}packages/contracts/generated/index.js`]: javaScript(),
  [`${repo}packages/contracts/generated/index.d.ts`]: await declarations(),
  [`${repo}python/contracts/src/contracts/__init__.py`]: python(),
};

if (process.argv.includes('--check')) {
  const stale = Object.keys(outputs).filter((file) => read(file) !== outputs[file]);
  if (stale.length > 0) {
    console.error('Out of date with the schema. Run `pnpm contracts:generate`:');
    for (const file of stale) console.error(`  ${relative(repo, file)}`);
    process.exit(1);
  }
} else {
  for (const [file, text] of Object.entries(outputs)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}
