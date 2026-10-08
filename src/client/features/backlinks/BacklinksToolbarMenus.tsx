import {
  ChevronDown,
  Gauge,
  Link2,
  MoreHorizontal,
  ShieldAlert,
  Target,
} from "lucide-react";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Spinner } from "@/client/components/ui/spinner";
import { DEFAULT_BACKLINKS_SPAM_THRESHOLD } from "@/types/schemas/backlinks";
import type { BacklinksRow } from "./backlinksPageTypes";
import { normalizeDisavowDomain } from "./exportDisavow";

export function BacklinksBestLinksMenu({
  hideSpam,
  onHideSpamChange,
}: {
  hideSpam: boolean;
  onHideSpamChange: (hideSpam: boolean) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" />}>
        <Link2 data-icon="inline-start" />
        Best links: {hideSpam ? "On" : "Off"}
        <ChevronDown data-icon="inline-end" className="opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuRadioGroup
          value={hideSpam ? "best" : "all"}
          onValueChange={(value) => onHideSpamChange(value === "best")}
        >
          <DropdownMenuRadioItem value="best">
            <span>
              <span className="block">Best links only</span>
              <span className="block text-xs text-muted-foreground">
                Scores below {DEFAULT_BACKLINKS_SPAM_THRESHOLD} or unknown
              </span>
            </span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="all">
            <span>
              <span className="block">All links (spammy included)</span>
              <span className="block text-xs text-muted-foreground">
                Includes scores {DEFAULT_BACKLINKS_SPAM_THRESHOLD} or higher
              </span>
            </span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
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
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Backlinks table actions"
            title="Backlinks table actions"
          />
        }
      >
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuItem
          onClick={() => void loadRatings(ratableDomains)}
          disabled={isLoadingRatings}
          title="Look up Ahrefs Domain Rating for each domain in the table"
        >
          {isLoadingRatings ? <Spinner /> : <Gauge />}
          Ahrefs DR
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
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
    <Button
      variant="outline"
      size="sm"
      disabled={disabled}
      onClick={onExport}
      title={
        disabled
          ? "Select rows to export a disavow file"
          : "Export a Google-format disavow file for the selected domains"
      }
    >
      <ShieldAlert data-icon="inline-start" />
      Export disavow file
      {selectedCount > 0 ? ` (${selectedCount})` : ""}
    </Button>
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
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label="Quick select backlinks"
          />
        }
      >
        <Target data-icon="inline-start" />
        Select
        <ChevronDown data-icon="inline-end" className="opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Quick select</DropdownMenuLabel>
          <DropdownMenuItem
            onClick={() => onSelectDomains(spam70)}
            disabled={spam70.length === 0}
          >
            Spam score ≥ 70 ({spam70.length})
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => onSelectDomains(spam60)}
            disabled={spam60.length === 0}
          >
            Spam score ≥ 60 ({spam60.length})
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => onSelectDomains(da10)}
            disabled={da10.length === 0}
          >
            DA ≤ 10 ({da10.length})
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={() => onSelectDomains(all)}
          disabled={all.length === 0}
        >
          Select all ({all.length})
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onClear}>Clear selection</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
