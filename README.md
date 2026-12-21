# Carbon

`-` [Carbon bot](https://discord.com/oauth2/authorize?client_id=855652438919872552&scope=bot+applications.commands&guild_id=824294231447044197)

A multipurpose bot having many cool features.

[Privacy Policy](PRIVACY.md) · Privacy and deletion requests: **@hrishikesh on Discord**.

## Statistics

Run `fh stats` and select **Insights** for the server's recorded total, busiest day,
active days, and current and longest daily streaks. The last seven complete UTC
days are compared with the seven before them. Biggest gains and drops use the
change in number of uses. Missing days count as zero, including any downtime.

Use `fh stats ping` to explore a single command across all four views. Aliases
resolve to the main name. Prefix and slash commands sharing a name count together.

The hourly report shows how many heists attracted players, average players per
heist (including empty ones), and the fraction of math quizzes solved. Outcomes
count in the hour the event finishes, even if it started in the previous hour.
These counters reset on restart and store no player identities.

## Setup

Requires Node.js 20.19 or newer and MongoDB.

```sh
npm ci
copy .EXAMPLE.env .env
npm run start
```

Fill in the required Discord token and MongoDB connection values in `.env` before starting. Optional API keys enable the commands that use those external services.

Use `npm run deploy` to register guild slash commands, and `npm run check` to validate all JavaScript source files.

Mafia transcripts use five-digit IDs, numbered oldest to newest. Before starting this
version for the first time, you can run `node scripts/import-mafia-transcripts.js` with the
bot stopped and the production `token` and `mongopath` environment variables. The
one-time import reads all Mafia log history, records transcript links in MongoDB,
and sets the next game ID to the historical count plus one. Subsequent runs do not
renumber transcripts or reset the counter. Recovered games use their original
game time when sorting. Deleted transcripts absent from the logs cannot be recovered
by this import.
If the bot's database has not been imported, the first transcript lookup or new
Mafia game imports the Discord log history automatically before proceeding. This
first request may take a few minutes while Discord history is paged.

Use `fh mafiatranscript <number>` in category `824986592653213717` to retrieve a
transcript. Both `1` and `00001` are accepted. The reply warns users not to share
the transcript or its link anywhere. New transcript announcements include the same
ID in the Mafia logs and channel `858295915428315136`.

## Message privacy

Use `fh privacy optout` to stop optional message tracking across Carbon,
`fh privacy optin` to enable it again, and `fh privacy status` to check your choice.
The preference persists across restarts. Startup stops if preferences cannot be loaded.

Opted-out authors are excluded from keyword highlights (including context), automatic
keyword reactions, AFK/last-ping capture, deleted/edited-message capture, skullboard
reposts, and new Mafia raw logs and HTML transcripts. Incoming AFK/last-ping capture
and highlight notifications are also disabled for opted-out recipients. Ordinary
message activity statistics exclude these users; explicit commands and game replies
are still processed, and economy/moderation records remain.

Opting out also clears active snipe and Mafia message caches and identifiable stored AFK/last-ping
history associated with the user. Previously delivered notifications, Discord reposts,
exported files, and published transcripts are not automatically removed. Contact the
bot operator to request removal of those copies. Quoted text manually copied into
another user's message cannot be attributed reliably to its original author.
Older AFK entries contain only the author's tag; entries under a previous tag may
require operator-assisted removal.

Deploy and restart the bot before advertising this control or selecting “Yes” for
the message-tracking opt-out question in Discord's intents review.

## Retired team event

The old attack, block, shield, lootbox, and lootbox-grant commands (including aliases) and automatic seasonal games are disabled. Manual `fh events` games remain available without team rewards. `fh tlb` now shows a general Team Leaderboard, and team displays show points and membership.

To clear old teams, use the live deployment's `mongopath` environment variable or root `.env`. First preview, then stop the bot and apply:

```sh
node scripts/reset-teams.js
node scripts/reset-teams.js --apply
```

The script backs up complete team documents as BSON Extended JSON under the Git-ignored `logs/team-backups/` directory before deleting the captured IDs. It clears memberships, scores, and event inventories with those teams; it does not modify coin balances or other collections. Keep the backup private. Deploy this code and restart the bot to disable the old commands and scheduler. The reset is explicit and never runs automatically on startup.

# Main Contributors

`-` Hrishikesh

⤷ [Discord](https://discordapp.com/users/598918643727990784)

⤷ [GitHub](https://github.com/HrishikeshS123)

`-` Dauntless

⤷ [Discord](https://discordapp.com/users/266432078222983169)

⤷ [GitHub](https://github.com/Dauntless7)

`-` Fellintron

⤷ [Discord](https://discordapp.com/users/786150805773746197)

⤷ [GitHub](https://github.com/Fellintron)

## Owner chat on Linux

Only the configured `chatOwnerId` in the configured guild can use `fh chat` or
the separate `fh eval` command. Eval runs JavaScript directly without the chat
review step. Keep the bot account and the owner's Discord account private.

Install Bubblewrap (on Debian or Ubuntu, `sudo apt install bubblewrap`). Use a
dedicated non-root account for Carbon. As that account, install the current
Codex CLI and sign in with ChatGPT using
[device authentication](https://developers.openai.com/codex/auth/).

```sh
npm install -g @openai/codex
codex login --device-auth
codex login status
```

Ensure the service uses the same HOME, PATH and CODEX_HOME as the login shell.
Keep Codex credentials outside the checkout. Restart Carbon and try
`fh chat list server roles` with DMs enabled. The original command is visible in
the guild channel and sent to Codex for planning. Use a private channel and
never include credentials. Review every action and argument in the DM before
approving. Cancel or wait two minutes to discard the plan. Use mentions or IDs
for precise targets. A failed step stops the plan without rolling back prior steps.

Try `fh chat run pwd and ls src in bash` to check the sandbox. Bash runs for up
to 30 seconds in /carbon with writable src and read-only node_modules and
package.json. Network, host services, Git metadata and the root .env are
unavailable. Source changes persist and can affect the running service on reload.
Only approve commands you understand. If /usr/bin/bwrap is missing or user
namespaces are blocked, terminal actions fail without falling back to host Bash.
