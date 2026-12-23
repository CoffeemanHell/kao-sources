/** A toggle's value: degoog sends "true"/"false"; anything else (missing, unreadable) is the default. */
export const toggle = (value: unknown, fallback = true) => {
  if (typeof value === "boolean") return value;
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (text === "true") return true;
  if (text === "false") return false;
  return fallback;
};

/** A "minimum …" field: a whole number from 0 up, else the default. */
export const minimum = (value: unknown, fallback: number) => {
  const number = Number.parseInt(String(value), 10);
  return number >= 0 ? number : fallback;
};
