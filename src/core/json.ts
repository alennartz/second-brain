/** A value that survives a JSON round trip unchanged in shape. */
export type Json = null | boolean | number | string | ReadonlyArray<Json> | JsonObject;

/** A JSON object: the shape tool arguments, settings, and stored rows carry. */
export type JsonObject = { readonly [key: string]: Json };

/** Whether `value` is JSON, the shape the tool result contract accepts. */
export function isJson(value: unknown): value is Json {
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") {return true;}
  if (Array.isArray(value)) {return value.every(isJson);}
  return isJsonObject(value);
}

/** Whether `value` is a JSON object, the shape callers index by key. */
export function isJsonObject(value: unknown): value is JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.values(value).every(isJson);
}

/** Whether `value` is the array part of a JSON value. */
function isJsonArray(value: Json): value is ReadonlyArray<Json> {
  return Array.isArray(value);
}

/** The object part of a JSON value, or undefined when the value is not an object. */
export function asJsonObject(value: Json | undefined): JsonObject | undefined {
  if (value === null || value === undefined || typeof value !== "object") {return undefined;}
  return isJsonArray(value) ? undefined : value;
}
