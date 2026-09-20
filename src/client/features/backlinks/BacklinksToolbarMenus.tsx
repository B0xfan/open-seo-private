import { useState } from "react";
import {
  ChevronDown,
  Download,
  Gauge,
  MoreHorizontal,
  ShieldAlert,
  Sheet,
  Target,
} from "lucide-react";
import type { CsvValue } from "@/client/lib/csv";
import { exportTableToSheets } from "@/client/lib/exportToSheets";
import type { BacklinksRow, BacklinksSearchState } from "./backlinksPageTypes";
import { exportBacklinksTabCsv } from "./export";
import { normalizeDisavowDomain } from "./exportDisavow";

export function BacklinksExportMenu({
  activeTab,
  exportTarget,
  headers,
  rows,
}: {
  activeTab: BacklinksSearchState["tab"];
  exportTarget: string;
  headers: string[];
  rows: CsvValue[][];
}) {
  const [isExportingSheets, setIsExportingSheets] = useState(false);
  const canExport = rows.length > 0 && !isExportingSheets;

  const handleExportToSheets = async () => {
    if (!canExport) return;
    setIsExportingSheets(true);
    try {
      await exportTableToSheets({
        headers,
        rows,
        feature: `backlinks_${activeTab}`,
      });
    } finally {
      setIsExportingSheets(false);
    }
  };

  return (
    <div className="dropdown dropdown-end">
      <div
        tabIndex={0}
        role="button"
        className={`btn btn-sm btn-ghost gap-1 ${rows.length === 0 ? "btn-disabled" : ""}`}
        aria-label="Export backlinks table"
      >
        <Download className="size-4" />
        Export
        <ChevronDown className="size-3 opacity-60" />
      </div>
      <ul
        tabIndex={0}
        role="menu"
        className="dropdown-content z-10 menu p-2 shadow-lg bg-base-100 border border-base-300 rounded-box w-56"
      >
        <li>
          <button
            type="button"
            onClick={() => void handleExportToSheets()}
            disabled={!canExport}
          >
            {isExportingSheets ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <Sheet className="size-4" />
            )}
            Export to Sheets
          </button>
        </li>
        <li>
          <button
            type="button"
            onClick={() =>
              exportBacklinksTabCsv({
                tab: activeTab,
                target: exportTarget,
                headers,
                rows,
              })
            }
            disabled={rows.length === 0}
          >
            <Download className="size-4" />
            Export CSV
          </button>
        </li>
      </ul>
    </div>
  );
}

export function BacklinksActionsMenu({
  isLoadingRatings,
  loadRatings,
  ratableDomains,
}: {
  isLoadingRatings: boolean;
  loadRatings: (domains: string[]) => void | Promise<void>;
  ratableDomains: string[];
}) {
  return (
    <div className="dropdown dropdown-end">
      <div
        tabIndex={0}
        role="button"
        className="btn btn-sm btn-ghost btn-square"
        aria-label="Backlinks table actions"
        title="Backlinks table actions"
      >
        <MoreHorizontal className="size-4" />
      </div>
      <ul
        tabIndex={0}
        role="menu"
        className="dropdown-content z-10 menu p-2 shadow-lg bg-base-100 border border-base-300 rounded-box w-52"
      >
        <li>
          <button
            type="button"
            onClick={() => void loadRatings(ratableDomains)}
            disabled={isLoadingRatings}
            title="Look up Ahrefs Domain Rating for each domain in the table"
          >
            {isLoadingRatings ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <Gauge className="size-4" />
            )}
            Ahrefs DR
          </button>
        </li>
      </ul>
    </div>
  );
}

/** Toolbar button, next to the Export menu, that downloads a Google-format
 * disavow file for the selected domains. Always visible (not just once rows
 * are selected) so it's discoverable before anyone knows to select rows;
 * disabled with no selection. */
export function BacklinksDisavowButton({
  selectedCount,
  onExport,
}: {
  selectedCount: number;
  onExport: () => void;
}) {
  const disabled = selectedCount === 0;
  return (
    <button
      type="button"
      className="btn btn-sm btn-outline gap-1"
      disabled={disabled}
      onClick={onExport}
      title={
        disabled
          ? "Select rows to export a disavow file"
          : "Export a Google-format disavow file for the selected domains"
      }
    >
      <ShieldAlert className="size-4" />
      Export disavow file
      {selectedCount > 0 ? ` (${selectedCount})` : ""}
    </button>
  );
}

/** Quick-select shortcuts for the common disavow workflows: pick everything
 * above a spam-score threshold, or every low-authority domain, in one click
 * instead of scrolling and checking rows by hand. */
export function BacklinksSelectMenu({
  rows,
  onSelectDomains,
  onClear,
}: {
  rows: BacklinksRow[];
  onSelectDomains: (domains: string[]) => void;
  onClear: () => void;
}) {
  const domainsWhere = (predicate: (row: BacklinksRow) => boolean) => [
    ...new Set(
      rows
        .filter(predicate)
        .map((row) => row.domainFrom)
        .filter((domain): domain is string => Boolean(domain))
        .map(normalizeDisavowDomain),
    ),
  ];
  const spam70 = domainsWhere((row) => (row.spamScore ?? 0) >= 70);
  const spam60 = domainsWhere((row) => (row.spamScore ?? 0) >= 60);
  const da10 = domainsWhere(
    (row) => row.domainFromRank != null && row.domainFromRank <= 10,
  );
  const all = domainsWhere(() => true);

  return (
    <div className="dropdown">
      <div
        tabIndex={0}
        role="button"
        className="btn btn-ghost btn-sm gap-1.5"
        aria-label="Quick select backlinks"
      >
        <Target className="size-3.5" />
        Select
        <ChevronDown className="size-3 opacity-60" />
      </div>
      <ul
        tabIndex={0}
        role="menu"
        className="dropdown-content z-10 menu p-2 shadow-lg bg-base-100 border border-base-300 rounded-box w-56"
      >
        <li className="menu-title">
          <span>Quick select</span>
        </li>
        <li>
          <button
            type="button"
            onClick={() => onSelectDomains(spam70)}
            disabled={spam70.length === 0}
          >
            Spam score ≥ 70 ({spam70.length})
          </button>
        </li>
        <li>
          <button
            type="button"
            onClick={() => onSelectDomains(spam60)}
            disabled={spam60.length === 0}
          >
            Spam score ≥ 60 ({spam60.length})
          </button>
        </li>
        <li>
          <button
            type="button"
            onClick={() => onSelectDomains(da10)}
            disabled={da10.length === 0}
          >
            DA ≤ 10 ({da10.length})
          </button>
        </li>
        <li>
          <hr className="my-1 border-base-300" />
        </li>
        <li>
          <button
            type="button"
            onClick={() => onSelectDomains(all)}
            disabled={all.length === 0}
          >
            Select all ({all.length})
          </button>
        </li>
        <li>
          <button type="button" onClick={onClear}>
            Clear selection
          </button>
        </li>
      </ul>
    </div>
  );
}
