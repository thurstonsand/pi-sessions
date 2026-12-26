import { compile, type Schema, type Validator } from "@earendil-works/pi-schema";

const validators = new WeakMap<Schema, Validator>();

function validatorFor<T>(schema: Schema<T>): Validator<T> {
  const compiled = validators.get(schema);
  if (compiled) return compiled as Validator<T>;
  const validator = compile(schema) as Validator<T>;
  validators.set(schema, validator);
  return validator;
}

export function parseValue<T>(schema: Schema<T>, value: unknown, context: string): T {
  const result = validatorFor(schema).validate(value);
  if (result.ok) return result.value;

  const [error] = result.errors;
  throw new Error(`${context}: ${error?.path || "/"} ${error?.message}`);
}

export function safeParseValue<T>(schema: Schema<T>, value: unknown): T | undefined {
  return validatorFor(schema).check(value) ? value : undefined;
}

export function parseRows<T>(schema: Schema<T>, rows: unknown[], context: string): T[] {
  return rows.map((row, index) => parseValue(schema, row, `${context} at row ${index + 1}`));
}

export function safeParseJson<T>(schema: Schema<T>, raw: string): T | undefined {
  try {
    return safeParseValue(schema, JSON.parse(raw));
  } catch {
    return undefined;
  }
}
