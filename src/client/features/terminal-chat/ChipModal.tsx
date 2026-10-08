import { useEffect, useState } from "react";
import {
  LOCATION_OPTIONS,
  getLanguageOptions,
} from "@/shared/keyword-locations";
import { XIcon } from "lucide-react";
import { Button } from "@/client/components/ui/button";
import { Checkbox } from "@/client/components/ui/checkbox";
import { Input } from "@/client/components/ui/input";
import type { ChipModalDefinition, ModalField } from "./chipModalTypes";
import type { ModalCompetitor } from "./useProjectContextData";
import type { ModalValues } from "./promptBuilders";

const TYPE_ANOTHER = "__type_another__";

// Native <select> styled to match the shadcn Input (DaisyUI is gone upstream).
const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

function resolveSource(
  source: string | undefined,
  ctx: {
    domain: string;
    projectName: string;
    currentGoal: string;
    countryName: string;
  },
): string {
  switch (source) {
    case "domain":
      return ctx.domain;
    case "projectName":
      return ctx.projectName;
    case "currentGoal":
      return ctx.currentGoal;
    case "countryName":
      return ctx.countryName;
    default:
      return "";
  }
}

function initialValues(
  fields: ModalField[],
  ctx: {
    domain: string;
    projectName: string;
    currentGoal: string;
    countryName: string;
    defaultLocationLabel: string;
    defaultLanguageLabel: string;
  },
): ModalValues {
  const values: ModalValues = {};
  for (const field of fields) {
    if (field.type === "checkbox") {
      values[field.key] = field.default === true;
    } else if (field.type === "location") {
      values[field.key] = ctx.defaultLocationLabel;
    } else if (field.type === "language") {
      values[field.key] = ctx.defaultLanguageLabel;
    } else if (field.source) {
      values[field.key] = resolveSource(field.source, ctx);
    } else if (typeof field.default === "string") {
      values[field.key] = field.default;
    } else if (field.type === "competitor") {
      values[field.key] = "";
    } else {
      values[field.key] = "";
    }
  }
  return values;
}

/**
 * Generic pop-up for the 8 chips that need one real choice before they can
 * write a good request (Audit stays one-click — see chip-modals-spec.md).
 * Field layout/labels/options come from terminal-bridge/chipModals.json;
 * this component only knows how to render the handful of field "type"s
 * that config uses and how to prefill them from the open project.
 */
export function ChipModal({
  chipId,
  definition,
  project,
  currentGoal,
  competitors,
  onCancel,
  onSubmit,
}: {
  chipId: string;
  definition: ChipModalDefinition;
  project: {
    domain: string;
    name: string;
    locationCode: number;
    languageCode: string;
  };
  currentGoal: string;
  competitors: ModalCompetitor[];
  onCancel: () => void;
  onSubmit: (values: ModalValues) => void;
}) {
  const defaultLocation =
    LOCATION_OPTIONS.find((o) => o.code === project.locationCode) ??
    LOCATION_OPTIONS.find((o) => o.code === 2840);
  const defaultLocationLabel = defaultLocation?.label ?? "United States";

  const languageOptionsForDefault = defaultLocation
    ? getLanguageOptions(defaultLocation.code)
    : [];
  const defaultLanguage =
    languageOptionsForDefault.find((l) => l.code === project.languageCode) ??
    languageOptionsForDefault[0];
  const defaultLanguageLabel = defaultLanguage?.label ?? "English";

  const countryName = defaultLocationLabel;

  const [values, setValues] = useState<ModalValues>(() =>
    initialValues(definition.fields, {
      domain: project.domain,
      projectName: project.name,
      currentGoal,
      countryName,
      defaultLocationLabel,
      defaultLanguageLabel,
    }),
  );
  const [competitorMode, setCompetitorMode] = useState<"select" | "custom">(
    competitors.length > 0 ? "select" : "custom",
  );

  // Re-seed once project context (goal/competitors) finishes loading —
  // the modal can open before that query resolves.
  useEffect(() => {
    setValues((prev) => {
      const next = { ...prev };
      for (const field of definition.fields) {
        if (field.source === "currentGoal" && !prev[field.key]) {
          next[field.key] = currentGoal;
        }
      }
      return next;
    });
    if (competitors.length > 0 && !values.competitor) {
      const first = competitors[0];
      setValues((prev) => ({
        ...prev,
        competitor: first.domain,
      }));
    }
    // Only re-run when the async data itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentGoal, competitors]);

  function setValue(key: string, value: string | boolean) {
    setValues((prev) => ({ ...prev, [key]: value }));
  }

  function isRequiredFilled(): boolean {
    for (const field of definition.fields) {
      if (!field.required) continue;
      if (field.showIf) {
        const controllingValue = values[field.showIf.field];
        if (controllingValue !== field.showIf.equals) continue;
      }
      const v = values[field.key];
      if (typeof v === "string" && v.trim().length === 0) return false;
    }
    return true;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div className="relative w-full max-w-sm rounded-2xl border bg-popover text-popover-foreground shadow-xl">
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <span className="rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-bold text-primary-foreground">
            {definition.title}
          </span>
          <span className="text-xs text-muted-foreground">
            {definition.skillLabel}
          </span>
        </div>

        <div className="max-h-[70vh] space-y-3 overflow-y-auto px-4 py-3">
          {definition.fields.map((field) => {
            if (
              field.showIf &&
              values[field.showIf.field] !== field.showIf.equals
            ) {
              return null;
            }

            return (
              <div key={field.key} className="space-y-1">
                <label className="block text-xs font-semibold text-muted-foreground">
                  {field.label}
                  {field.required ? (
                    <span className="ml-0.5 text-destructive">*</span>
                  ) : null}
                </label>

                {field.type === "readonly" ? (
                  <Input
                    type="text"
                    disabled
                    value={String(values[field.key] ?? "")}
                    className="h-9"
                  />
                ) : null}

                {field.type === "text" ? (
                  <Input
                    type="text"
                    value={String(values[field.key] ?? "")}
                    onChange={(e) => setValue(field.key, e.target.value)}
                    className="h-9"
                  />
                ) : null}

                {field.type === "select" ? (
                  <select
                    value={String(values[field.key] ?? "")}
                    onChange={(e) => setValue(field.key, e.target.value)}
                    className={SELECT_CLASS}
                  >
                    {(field.options ?? []).map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                ) : null}

                {field.type === "checkbox" ? (
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={values[field.key] === true}
                      onCheckedChange={(checked) =>
                        setValue(field.key, checked)
                      }
                    />
                    {field.label}
                  </label>
                ) : null}

                {field.type === "competitor" ? (
                  competitorMode === "select" ? (
                    <select
                      value={String(values[field.key] ?? "")}
                      onChange={(e) => {
                        if (e.target.value === TYPE_ANOTHER) {
                          setCompetitorMode("custom");
                          setValue(field.key, "");
                        } else {
                          setValue(field.key, e.target.value);
                        }
                      }}
                      className={SELECT_CLASS}
                    >
                      {competitors.map((c) => (
                        <option key={c.id} value={c.domain}>
                          {c.name ? `${c.name} (${c.domain})` : c.domain}
                        </option>
                      ))}
                      <option value={TYPE_ANOTHER}>— Type another… —</option>
                    </select>
                  ) : (
                    <Input
                      type="text"
                      placeholder="competitor domain"
                      value={String(values[field.key] ?? "")}
                      onChange={(e) => setValue(field.key, e.target.value)}
                      className="h-9"
                    />
                  )
                ) : null}

                {field.type === "location" ? (
                  <select
                    value={String(values[field.key] ?? "")}
                    onChange={(e) => setValue(field.key, e.target.value)}
                    className={SELECT_CLASS}
                  >
                    {LOCATION_OPTIONS.map((option) => (
                      <option key={option.code} value={option.label}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : null}

                {field.type === "language"
                  ? (() => {
                      const dependsOnKey = field.dependsOn;
                      const selectedCountryLabel = dependsOnKey
                        ? String(values[dependsOnKey] ?? "")
                        : "";
                      const locationForLanguage =
                        LOCATION_OPTIONS.find(
                          (o) => o.label === selectedCountryLabel,
                        ) ?? defaultLocation;
                      const languageOptions = locationForLanguage
                        ? getLanguageOptions(locationForLanguage.code)
                        : [];
                      return (
                        <select
                          value={String(values[field.key] ?? "")}
                          onChange={(e) => setValue(field.key, e.target.value)}
                          className={SELECT_CLASS}
                        >
                          {languageOptions.map((option) => (
                            <option key={option.code} value={option.label}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      );
                    })()
                  : null}
              </div>
            );
          })}
        </div>

        <div className="px-4 pb-2">
          <Button
            type="button"
            size="sm"
            disabled={!isRequiredFilled()}
            className="w-full"
            onClick={() => onSubmit(values)}
          >
            {definition.submitLabel}
          </Button>
        </div>
        <p className="px-4 pb-3 text-center text-[11px] leading-snug text-muted-foreground">
          Adds the request to the chat box. Review it, then press Enter.
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="Close"
          onClick={onCancel}
          className="absolute right-3 top-3"
        >
          <XIcon />
        </Button>
      </div>
    </div>
  );
}
