import { BRIDGE_HTTP_ORIGIN } from "./terminalBridge";

export type ModalFieldType =
  | "readonly"
  | "text"
  | "select"
  | "checkbox"
  | "competitor"
  | "location"
  | "language";

export type ModalField = {
  key: string;
  label: string;
  type: ModalFieldType;
  required?: boolean;
  options?: string[];
  default?: string | boolean;
  /** One of: "domain" | "projectName" | "currentGoal" | "countryName" — resolved from project data. */
  source?: string;
  showIf?: { field: string; equals: string };
  /** For type "language": the key of the "location" field whose country narrows the language list. */
  dependsOn?: string;
};

export type ChipModalDefinition = {
  title: string;
  skillLabel: string;
  submitLabel: string;
  fields: ModalField[];
};

export type ChipModalMap = Record<string, ChipModalDefinition>;

export async function fetchChipModals(): Promise<ChipModalMap> {
  const res = await fetch(`${BRIDGE_HTTP_ORIGIN}/chip-modals`);
  return res.json();
}
