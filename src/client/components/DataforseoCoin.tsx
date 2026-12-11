import { Coins } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";

const DATAFORSEO_TIPS = {
  full: "Uses DataForSEO credit",
  some: "Some parts use DataForSEO credit",
} as const;

export type DataforseoUse = keyof typeof DATAFORSEO_TIPS;

export function DataforseoCoin({ uses }: { uses: DataforseoUse }) {
  const tip = DATAFORSEO_TIPS[uses];
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        className="ml-auto inline-flex text-amber-700 dark:text-amber-400"
      >
        <Coins className="size-3.5" role="img" aria-label={tip} />
      </TooltipTrigger>
      {/* Light look (approved mockup); [&>*]:hidden drops the dark arrow. */}
      <TooltipContent
        side="right"
        className="border border-amber-200 bg-amber-50 text-amber-950 shadow-sm dark:border-amber-800 dark:bg-amber-950 dark:text-amber-50 [&>*]:hidden"
      >
        {tip}
      </TooltipContent>
    </Tooltip>
  );
}
