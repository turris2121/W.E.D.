# World Economic Dashboard (W.E.D.)

A self-updating dashboard covering about 195 countries:

- **Politics:** the form of government; the head of state and head of government and how each is chosen; the legislature's chambers, with seats, electoral system, term length and last election; and national elections from the past 2 years plus upcoming ones, with winners where recorded.
- **Economy:** population, GDP, GDP per capita, growth and inflation (World Bank); currency and exchange rate against the US dollar (updated daily).

Every day at 06:00 UTC a GitHub Action runs `scripts/fetch_all.py`, commits the new data and redeploys the site to GitHub Pages.

## Data sources (all free, no API keys)

| Source | Provides | Refreshed |
|---|---|---|
| [Wikidata](https://www.wikidata.org) + [World Bank](https://data.worldbank.org) | country list, capitals, currencies, regions | weekly |
| [World Bank API](https://data.worldbank.org) | population, GDP, GDP per capita, growth, inflation | daily (data itself is annual) |
| [open.er-api.com](https://www.exchangerate-api.com/docs/free) | USD exchange rates | every 12 h |
| [Wikidata SPARQL](https://query.wikidata.org) | government form, leaders, how offices are filled, elections | daily |
| [IPU Parline](https://data.ipu.org) | chambers, seats, electoral system, term, last election | weekly |
| [BIS](https://data.bis.org) | central bank policy rates, CPI inflation, exchange rates (13 central banks) | daily |
| [OECD Economic Outlook](https://www.oecd.org/economic-outlook/) + [IMF WEO](https://www.imf.org/en/Publications/WEO) via [DBnomics](https://db.nomics.world) | government budget balance and debt, with projections | daily |
| [EIA Short-Term Energy Outlook](https://www.eia.gov/outlooks/steo/) via DBnomics + World Bank | Brent oil and gas prices with EIA projections; net energy imports | daily |
| [ILOSTAT](https://ilostat.ilo.org) (SDMX API) | ILO harmonised unemployment, national survey rates with coverage and break metadata, LU4, participation, minimum wages, average earnings | weekly |
| [FAOSTAT](https://www.fao.org/faostat/) bulk downloads | food balance sheets (diet, production, imports, exports, import dependency) and detailed trade matrix (food import suppliers) | weekly check; re-downloaded only when FAO publishes |
| [Ember](https://ember-energy.org/data/) + [Our World in Data](https://ourworldindata.org/energy) | electricity generation and capacity by source; full energy mix; oil, gas and coal production vs use | daily check |
| [Global Energy Monitor](https://globalenergymonitor.org/projects/global-integrated-power-tracker/) | power plants announced, in pre-construction and under construction, by country and technology | daily check |
| [World Bank Pink Sheet](https://www.worldbank.org/en/research/commodity-markets) | monthly oil, gas and coal prices (also used as the actual oil price in the Central banks tab) | daily check |
| [WHO Global Health Observatory](https://www.who.int/data/gho) + [Global Health Estimates](https://www.who.int/data/global-health-estimates) | life expectancy, child and maternal deaths, causes of death, doctors, nurses, beds, coverage, health spending, risk factors | weekly |
| [DTCC Public Price Dissemination](https://pddata.dtcc.com/ppd/cftcdashboard) | USD/MXN option trades from the last year: expected range, weekly trend, strikes about to expire, largest expirations, unusual strikes (Peso options tab; summaries only) | daily |
| [Banco de México survey of private-sector specialists](https://www.banxico.org.mx/publicaciones-y-prensa/encuestas-sobre-las-expectativas-de-los-especialis/encuestas-expectativas-del-se.html) (key `BANXICO_KEY`) | peso forecasts for year-end: median, quartiles, lowest and highest (Peso options tab) | daily check; monthly data |
| Banco de México (FIX and target rate), [FRED](https://fred.stlouisfed.org) (Fed target, dollar index, VIX), [CFTC Commitments of Traders](https://publicreporting.cftc.gov/resource/gpe5-46if.json) (peso futures) | what drives the peso, and whether it has predicted the peso in the past (Peso options tab) | daily check; futures weekly |
| [US Census Bureau](https://www.census.gov/foreign-trade) (key `CENSUS_KEY`) | US imports from Mexico by ship: monthly value and weight by product, in `site/data/ussea.json`. Read by the [boats page of IE.T.](https://turris2121.github.io/IE.T./barcos.html), not by a tab here | daily check (data is monthly) |

If a source fails, the previous copy in `data/raw/` is used and the page shows a warning.

## Setup (one time)

1. **Install git and Python on your Mac** (if you haven't already): run `xcode-select --install`.
2. **Create a GitHub repo** and push this folder:
   ```sh
   cd ~/world-dashboard
   git init -b main && git add . && git commit -m "Initial dashboard"
   git remote add origin https://github.com/<you>/world-dashboard.git
   git push -u origin main
   ```
3. In the repo, open **Settings → Pages** and set **Source** to **GitHub Actions**.
4. Open the **Actions** tab, choose **Update dashboard**, then **Run workflow**. When it finishes, the site is at `https://<you>.github.io/world-dashboard/`.

## Run locally

```sh
pip3 install -r requirements.txt
python3 scripts/fetch_all.py            # add --force to ignore cache ages
python3 -m http.server -d site 8000     # then open http://localhost:8000
```

At the end the script prints a coverage report: the percentage of countries that have each field.

### Peso options: upcoming dates

`scripts/peso_events.json` is edited by hand from the official calendars linked in it. Past dates drop off by themselves. Add Banxico's decisions for 2027 when it publishes them, and refresh the list about twice a year.

### Peso options: Citi survey and named bank forecasts

These have no free automatic feed. After each Citi survey (about every two weeks), edit `scripts/peso_forecasts.json`: the medians, lowest and highest, the date and the link. The tab marks them "may be out of date" after 30 days.

### Peso options: 3D graph on your computer

The public page has a 3D graph of groups: every dot combines at least 3 trades. To see every single trade, with a list, run this and open `http://localhost:8000/#pesooptions`:

```sh
python3 scripts/pesooptions.py --local
python3 -m http.server -d site 8000
```

The trades go to `site/local/`, which git ignores. Don't run `--local` in the GitHub workflow: everything in `site/` is published.

## Fixing or adding data

Wikidata is crowd-edited and doesn't record every detail (how a head of state is chosen is the most common gap). To correct a country, add it to `scripts/overrides.json` under its ISO3 code. Overrides are merged on top of the fetched data and always win:

```json
"ITA": { "politics": { "head_of_state": { "selection": "Elected by Parliament in joint session plus regional delegates" } } }
```

## Notes
- The "Next (estimated)" legislative date is the last election year plus the term length. Snap elections can make it wrong. Dates from Wikidata take priority.
- GitHub turns off scheduled workflows in repos with no activity for 60 days. The daily data commits normally count as activity.
- IPU data is licensed CC BY-NC-SA 4.0 (non-commercial).

## Telegram alerts

Every daily run compares the new data with the last run and sends a Telegram message when something changes:
a warning sign starts flashing (debt crossing 60/70/90/100% of GDP, interest above 25% of revenue, risk premium
above 5 pp, current-account deficit above 3% of GDP, reserves below the IMF adequacy level, rate gap vs the Fed
below 2 pp, currency down 5%+ in a month), the IMF debt projection is revised up by 1 pp or more, or the risk
premium jumps. Mexico is a priority country (also tells you when a sign eases). Edit `scripts/alerts_config.json`
to change countries and thresholds.

Setup (once):
1. In Telegram, open **@BotFather**, send `/newbot`, pick a name and a username ending in `bot`, and copy the token.
2. Open your new bot and press **Start**.
3. In a browser, open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy the number after `"chat":{"id":`.
4. In GitHub: **Settings → Secrets and variables → Actions → New repository secret**: add `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`.
5. **Actions → Update dashboard → Run workflow**. The first run sends a summary of what is flashing today.
