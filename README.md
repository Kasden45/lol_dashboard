# 2KPI

A League of Legends dashboard for a group of friends. It collects their Solo/Duo, Flex, Clash and Ranked 5s games on EUNE, and records LP every 10 minutes, because Riot doesn't provide past LP.

## How it works

- Supabase calls `POST /api/update` every 10 minutes. The route answers at once and works in the background for up to 5 minutes.
- An update reads everyone's rank first, then lists new matches and downloads the ones that are missing. For a new player that includes every match Riot still has, which can take several updates.
- `lol.rank_readings` gets a row when a rank changes. The view `lol.lp_changes` turns the rows into LP gained and lost, with the match that caused each change when only one fits.
- While someone has the main page open, it asks `/api/live` every minute who is in a game, and the server asks Riot at most once a minute. Riot gives the champions, queue and start time of a live game, but no positions, scores or gold, so positions are worked out from how often each champion is played where (`lol.champion_positions`, which grows with every saved match), the summoner spells and the friends' own games. Champion names and icons come from Riot's Data Dragon.
- All tables are in the `lol` schema, which Supabase's public web API does not expose. Only the server connects to the database.
- After the matches, an update reads their timelines, newest first. They give solo deaths, the longest time without dying, the gold left at the end, and the level and XP difference to the lane opponent at 10 and 15 minutes, which are added to the saved Riot fields. Past games fill in over several updates, and until then they don't count for these stats.
- The pages read the games of the chosen week, month, season or custom dates and work out every stat from them. Weeks and months follow Warsaw time. Seasons follow the dates set in the admin panel, because Riot's match data doesn't name the season.
- Weekly titles and the weekly challenge are worked out live. An hour after a week ends, the next update saves its winners in `lol.winners`. The most votes decide the next challenge, unless the admin picked one.
- Champion icons are loaded from Riot's Data Dragon by the visitor's browser. Without them, the pages still show the names.
- Everyone can show or hide leaderboard columns, one by one or all at once. The choice is kept in a cookie in their own browser. A stat's group in the admin panel decides whether it starts out shown.
- `/admin` adds and removes players, chooses the stats and sets season dates. Every field Riot returns for a player is stored, so a stat added later also covers past games. Averages skip games where Riot leaves the field out, unless the stat has “Missing means zero” turned on.

## Set up on Vercel

1. Create a Supabase project in Frankfurt.
2. Import this repository in Vercel and add these environment variables for Production:

   | Name | Value |
   | --- | --- |
   | `DATABASE_URL` | Supabase's **Transaction pooler** connection string, with the database password filled in |
   | `RIOT_API_KEY` | The Riot API key |
   | `SITE_PASSWORD` | The password your group shares to open the site. Changing it signs everyone out |
   | `ADMIN_PASSWORD` | A different password, for the admin panel |
   | `ROSTER` | The first players' Riot IDs, such as `Name#EUNE, Other Name#TAG` |

3. Deploy. The build creates the tables, adds the roster and starts the 10-minute timer. The first update runs within 10 minutes.

`lol.update_runs` in Supabase shows what each update did, including errors.

## Run it locally

Needs Node 22.18 or later and Postgres. Copy `.env.example` to `.env`, then:

```sh
npm install
node --env-file=.env scripts/migrate.ts
node --env-file=.env scripts/update.ts        # one update; add --all to load the whole history
npm run dev
```

`npm test` needs `TEST_DATABASE_URL`, pointing to an empty database.

## Back up LP

Riot can't provide past LP, so the site saves a copy every week. This needs a **private** Blob store connected to the project in Vercel (Storage, Create, Blob). The copies are in its `lp-history` folder, and the admin panel shows when the last one was saved.

To restore one, download it and paste it into Supabase's SQL editor. Readings that already exist are skipped. `npm run --silent export-lp > lp.sql` makes the same file by hand.

2KPI isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games.
