/** A value that survives a JSON round trip unchanged in shape. */
export type Json = null | boolean | number | string | Array<Json> | { [key: string]: Json };

/** Whether `value` is JSON, the shape the tool result contract accepts. */
export function isJson(value: unknown): value is Json {
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") {return true;}
  if (Array.isArray(value)) {return value.every(isJson);}
  return !!value && typeof value === "object" && Object.values(value).every(isJson);
}
