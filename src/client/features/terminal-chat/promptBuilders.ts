// Turns a filled-in chip modal's field values into the request text typed
// into the terminal. One small function per modal (rather than a single
// string-template substitution) because a few of them have real
// conditional wording (SEO Blog's new-page vs improve-existing-page,
// Outrank's optional focus) that a plain {placeholder} template can't
// express cleanly. Every one ends with the same reminder to use OpenSEO's
// own tools for search data, matching the same instruction already in the
// terminal session's system prompt (see terminal-bridge/bridge.js) — said
// twice on purpose, since a modal request is the moment a skill is most
// likely to reach for its own "optional DataForSEO MCP" section.

const SEARCH_DATA_REMINDER = "Use OpenSEO's tools for any search data.";

export type ModalValues = Record<string, string | boolean>;

function str(values: ModalValues, key: string): string {
  const value = values[key];
  return typeof value === "string" ? value.trim() : "";
}

function bool(values: ModalValues, key: string): boolean {
  return values[key] === true;
}

export function buildModalPrompt(chipId: string, values: ModalValues): string {
  switch (chipId) {
    case "seo-strategy":
      return (
        `Run the seo-plan skill for ${str(values, "site")}. ` +
        `Business type: ${str(values, "industry")}. ` +
        `Main goal: ${str(values, "goal")}. ` +
        `Time frame: ${str(values, "timeframe")}. ` +
        `Use the project's saved competitors and key pages for context. ` +
        `Save a report to this project. ${SEARCH_DATA_REMINDER}`
      );

    case "seo-blog": {
      const mode = str(values, "mode");
      const existingUrl = str(values, "existingUrl");
      const modeText =
        mode === "Improve an existing page" && existingUrl
          ? `improving the existing page at ${existingUrl}`
          : "a new page";
      return (
        `Write an SEO content brief for '${str(values, "topic")}' as a ` +
        `${str(values, "pageType")} on ${str(values, "site")} (${modeText}). ` +
        `Save it to this project. ${SEARCH_DATA_REMINDER}`
      );
    }

    case "outrank": {
      const focus = str(values, "focus");
      const focusText = focus ? ` Focus on ${focus}.` : "";
      return (
        `Run the competitor-analysis skill: ${str(values, "site")} vs. ` +
        `${str(values, "competitor")}.${focusText} Save what to fix to ` +
        `this project. ${SEARCH_DATA_REMINDER}`
      );
    }

    case "ai-search":
      return (
        `Run the seo-geo skill on ${str(values, "pageOrTopic")} for AI ` +
        `Overviews, ChatGPT, and Perplexity readiness. Market: ` +
        `${str(values, "country")} / ${str(values, "language")}. ` +
        `Save a report to this project. ${SEARCH_DATA_REMINDER}`
      );

    case "schema":
      return (
        `Run the seo-schema skill on ${str(values, "pageUrl")}. Focus: ` +
        `${str(values, "focus")}. Save a report to this project.`
      );

    case "refresh":
      return (
        `Run seo-drift — ${str(values, "action")} — for ` +
        `${str(values, "pageUrl")}. Save a report to this project.`
      );

    case "keywords": {
      const gscText = bool(values, "useGsc")
        ? " Include Search Console striking-distance queries."
        : "";
      return (
        `Run keyword-research for: ${str(values, "topics")}. Market: ` +
        `${str(values, "country")} / ${str(values, "language")}.${gscText} ` +
        `Save the good ones to this project. ${SEARCH_DATA_REMINDER}`
      );
    }

    case "local":
      return (
        `Run local-seo for ${str(values, "businessName")} in ` +
        `${str(values, "area")}. Customer search phrases: ` +
        `${str(values, "phrases")}. Save a report to this project. ` +
        `${SEARCH_DATA_REMINDER}`
      );

    default:
      return "";
  }
}
