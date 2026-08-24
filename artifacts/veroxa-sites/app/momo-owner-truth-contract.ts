export const MOMO_OWNER_TRUTH_FIELD_INPUTS = [
  ["identity.display_name", "identity", "Restaurant name", "text"],
  ["identity.legal_name", "identity", "Legal business name", "text"],
  ["identity.cuisine", "identity", "Cuisine and specialties", "textarea"],
  ["address.primary", "address", "Street address", "text"],
  ["phone.primary", "phone", "Public phone", "tel"],
  ["hours.regular", "hours", "Regular business hours", "textarea"],
  ["hours.special", "hours", "Special or holiday hours", "textarea"],
  ["menu.primary", "menu", "Menu URL or description", "textarea"],
  ["services.active", "services", "Active services (comma separated)", "textarea"],
  ["services.delivery", "services", "Delivery services", "textarea"],
  ["services.catering", "services", "Catering services", "textarea"],
  ["claims.dietary", "claims", "Dietary claims", "textarea"],
  ["claims.halal", "claims", "Halal claim", "halal_select"],
  ["brand.voice", "brand", "Brand voice", "textarea"],
  ["brand.positioning", "brand", "Brand positioning", "textarea"],
  ["goals.primary", "goals", "Primary restaurant goals", "textarea"],
  ["goals.audience", "goals", "Priority audience", "textarea"],
  ["goals.customer_action", "goals", "Desired customer action", "textarea"],
] as const;

export type MomoOwnerTruthFieldKey =
  typeof MOMO_OWNER_TRUTH_FIELD_INPUTS[number][0];

const label = (value: string) => value
  .replaceAll("_", " ")
  .replace(/\b\w/gu, (character) => character.toUpperCase());

export function momoOwnerTruthEditableValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value.map(momoOwnerTruthEditableValue).filter(Boolean).join(", ");
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    if (typeof record.value === "string") return record.value;
    return Object.entries(record)
      .map(([key, item]) => `${label(key)}: ${momoOwnerTruthEditableValue(item)}`)
      .join(" · ");
  }
  return value === null || value === undefined ? "" : String(value);
}

export function momoOwnerTruthStoredValue(
  key: string,
  raw: string,
): unknown {
  const normalized = raw.trim();
  if (key === "claims.halal") return [normalized.toLowerCase()];
  if (
    key.startsWith("services.")
    || key.startsWith("goals.")
    || key.startsWith("claims.")
  ) {
    return normalized.split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return { text: normalized };
}

