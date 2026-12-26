// Generated from contracts.schema.json by `pnpm contracts:generate`. Do not edit.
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
  return `${instancePath}${field ? `/${field}` : ''}: ${message}`;
}

function parser(name) {
  const validate = ajv.compile({ $ref: `contracts#/$defs/${name}` });
  return (value) => {
    if (validate(value)) return value;
    throw new ContractError(`Not a valid ${name}. ${validate.errors.map(describe).join('; ')}`);
  };
}

export const ExitCode = Object.freeze({ finished: 0, budget_reached: 10, harness_error: 20, cancelled: 143 });
export const parseTrialSpec = parser('TrialSpec');
export const parseTraceEvent = parser('TraceEvent');
export const parseExitCode = parser('ExitCode');
export const parseGradeRequest = parser('GradeRequest');
export const parseGradeResult = parser('GradeResult');
export const parseTrialOutput = parser('TrialOutput');
export const parseGatewayError = parser('GatewayError');
export const parseHarnessManifest = parser('HarnessManifest');
