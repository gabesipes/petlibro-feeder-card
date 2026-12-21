# Petlibro Feeder Card

A Home Assistant dashboard card for the **PETLIBRO One RFID Smart Feeder**, built on the entities that the [Petlibro Local](https://github.com/smcneece/petlibro-local) add-on publishes. It also works with the Granary Smart Feeder (no food door, no per-pet tracking).

![Preview](images/preview.png)

## What it shows

- **Status:** online/offline, food door, AC or backup battery, Wi-Fi signal
- **Alerts:** Low Food, Food Door Jammed, Refill Due, On Battery Power, Backup Battery Low, Desiccant Due and cleaning reminders, shown only while active
- **Last fed / Next meal:** relative times, how much came out, and a warning if the last feed came out short or failed
- **Feed now:** a portion stepper (sets *Feed Now Portions*), a Feed button with tap-again confirmation, and an Open Door button
- **Schedule:** every feeding plan with its time, days and amount, marked Next, Done today, Skipped today / tomorrow or Off, with a Skip Next / Undo button and an Enabled switch
- **Pets:** for each pet with meal tracking, feeder visits and eating time today, and when it last ate, with the pet's photo when Petlibro Local has one (the pet's *Photo* entity), otherwise its initial

Tapping a tile, chip, alert or pet opens that entity's more-info dialog.

## Requirements

- Home Assistant 2025.1 or newer
- Petlibro Local **2026.12.3 or newer**, with Home Assistant discovery on. Older versions work, but the Schedule section needs the per-plan Enabled / Skip Next switches added in 2026.12.3

## Installation

### HACS (custom repository)

1. HACS → ⋮ → **Custom repositories**
2. Add `https://github.com/gabesipes/petlibro-feeder-card` with type **Dashboard**
3. Find **Petlibro Feeder Card**, download it, and reload the browser

### Manual

1. Copy `dist/petlibro-feeder-card.js` to `/config/www/`
2. Settings → Dashboards → ⋮ → Resources → add `/local/petlibro-feeder-card.js` as a JavaScript module

## Configuration

Add the card from the dashboard editor (search for *Petlibro Feeder*) and pick the feeder; everything else is optional. In YAML:

```yaml
type: custom:petlibro-feeder-card
device: 1a2b3c4d5e6f...      # the feeder's device id (the picker fills this in)
name: Kitchen Feeder          # optional, defaults to the device name
show_schedule: true
show_pets: true
show_alerts: true
show_open_door: true
confirm_feed: true            # first tap arms, second tap feeds
pets:                         # optional; empty = every pet with meal tracking
  - 9f8e7d6c5b4a...
portion_display: both         # both | portions_grams | all | portions | cups | grams
portions_per_cup: 12          # One RFID: 1 portion ≈ 1/12 cup
grams_per_portion: 11.3       # needed for grams; weigh it for your food
```

With two feeders, add one card per feeder and list each feeder's pets under `pets`.

| Option | Default | |
|---|---|---|
| `device` | *(required)* | Petlibro feeder device |
| `name` | device name | Card title |
| `show_schedule` | `true` | Feeding plans with Skip Next and Enabled controls |
| `show_pets` | `true` | Per-pet meal visits for today |
| `show_alerts` | `true` | Active problem alerts |
| `show_open_door` | `true` | Open Door button |
| `confirm_feed` | `true` | Require a second tap to feed |
| `pets` | all | Pet devices to show |
| `portion_display` | `both` | How amounts are written: `both` (portions and cups), `portions_grams`, `all` (portions, cups and grams), `portions`, `cups` or `grams` |
| `portions_per_cup` | `12` | Used for the cup amounts |
| `grams_per_portion` | *(none)* | Used for the gram amounts |

### Grams

How much a portion weighs depends on your food, so there's no default. Run **Feed calibration** in the Petlibro Local add-on (the feeder's Maintenance tab), which weighs a few dispenses for you, and enter its result as `grams_per_portion`. Until it's set, the gram options show portions instead.

The accent color follows your theme's primary color. To change it for this card only, set `--petlibro-accent-color` with card-mod or in your theme.

## How it finds entities

The card reads the feeder's entities from the device you pick, using the ids Petlibro Local gives them (`<domain>.petlibro_<serial>_<key>`, for example `button.petlibro_…_feed_now`). If you've renamed an entity id, it falls back to the entity's name. Pets are the *Pet* devices Petlibro Local creates.

## Notes

- Feed Now first sets *Feed Now Portions* to the stepper's value, then presses *Feed Now*
- Skip Next and the Enabled switch go through the same path as the add-on's Schedule tab
- Not affiliated with PETLIBRO

## Credits

Built on [Petlibro Local](https://github.com/smcneece/petlibro-local) by [smcneece](https://github.com/smcneece), which does all the work of talking to the feeder. This card only displays and controls the entities it publishes, so questions about the feeder itself, its connection or its entities belong there.

## License

MIT
