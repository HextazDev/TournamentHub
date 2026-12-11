export const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export const DISCORD_SNOWFLAKE_REGEX = /^\d{17,20}$/;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
