@../AGENTS.md

# John's copy

This checkout is John's own copy of OpenSEO. The rules above come from the original project (every-app/open-seo); where they talk about their deploys, CI or maintainers, the facts below win.

- **Remotes.** `private` (B0xfan/open-seo-private) is the real home: `main` tracks `private/main`, and pushes go there. `origin` (B0xfan/open-seo) is the old public fork; do not push to it. There is no `upstream` remote: the copy is cut off from every-app/open-seo, so don't pull, merge or suggest their updates unless John asks.
- **How it runs.** Only on John's Mac, in Docker (Colima), from `compose.yaml` in this folder. The image is the one `.env` names in `OPEN_SEO_IMAGE` (`ghcr.io/b0xfan/open-seo-private:latest`), not every-app's. Start it only through `~/Projects/A4/06 AI Team/AI Team Knowledge/Scripts/openseo-start.sh`, which pins the Compose project name to `openseo`; a plain `docker compose up` here makes a new, empty database.
- **Releasing a change.** Push to `private/main`. GitHub (`docker-image.yml`, which runs only on the private repo) builds the arm64 image, checks every page, and only then moves `:latest`. Then pull the image on the Mac and restart through the start script. Back up the data volume first (`~/Backups/openseo/`). None of the Cloudflare, Every App, `deploy:*` or `wrangler deploy` paths in AGENTS.md apply here.
- **John's own additions** (not in the original): the Chat tab with a Claude Code terminal (`terminal-bridge/`, its buttons in `chips.json` and pop-up forms in `chipModals.json`), the bridge that runs AI features on John's Claude plan (`claude-ai-bridge/`; `OPENROUTER_*` come only from `.env`), the disavow export on Backlinks, and the coin icon on menu items that spend DataForSEO credit.
- **Browser checks** use a hidden WebKit browser, never Chrome.
- **Work notes** for jobs on this copy live in A4 (`~/Projects/A4/03 WiP/`, folders named `*openseo*`). Read the latest one before a bigger job.
