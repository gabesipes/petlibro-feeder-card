/*
 * Petlibro Feeder Card
 * A Home Assistant dashboard card for the PETLIBRO One RFID Smart Feeder,
 * built on the entities that the Petlibro Local add-on publishes over MQTT.
 * https://github.com/smcneece/petlibro-local
 *
 * MIT License
 */

const CARD_VERSION = "0.1.0";
const CARD_TAG = "petlibro-feeder-card";

console.info(
  `%c PETLIBRO-FEEDER-CARD %c v${CARD_VERSION} `,
  "color:#fff;background:#e5734a;font-weight:700;border-radius:4px 0 0 4px;padding:2px 4px",
  "color:#e5734a;background:#fff3ee;font-weight:700;border-radius:0 4px 4px 0;padding:2px 4px"
);

/* ── Entity map ──────────────────────────────────────────────────────────
 * key -> [domain, fallback friendly-name suffix]. Petlibro Local gives every
 * entity the id <domain>.petlibro_<serial>_<key>; the name is only used when a
 * user has renamed the entity id.                                          */
const KEYS = {
  feed_now:         ["button", "Feed Now"],
  feed_portions:    ["number", "Feed Now Portions"],
  open_door:        ["button", "Open Door"],
  last_fed:         ["sensor", "Last Fed"],
  next_meal:        ["sensor", "Next Meal"],
  last_feed_result: ["sensor", "Last Feed Result"],
  battery:          ["sensor", "Battery"],
  on_ac_power:      ["binary_sensor", "On AC Power"],
  door:             ["binary_sensor", "Food Door"],
  rssi:             ["sensor", "Signal Strength"],
  desiccant_days:   ["sensor", "Desiccant Days Remaining"],
};

const ALERTS = {
  door_jam:        ["Food door jammed",  "mdi:door-closed-lock",    "error"],
  food_low:        ["Low food",          "mdi:cup-off-outline",    "error"],
  food_refill_due: ["Refill due",        "mdi:silo-outline",        "warning"],
  power_battery:   ["On battery power",  "mdi:power-plug-off",      "warning"],
  battery_low:     ["Backup battery low","mdi:battery-alert",       "warning"],
  desiccant_due:   ["Desiccant due",     "mdi:air-filter",          "info"],
  bowl_due:        ["Clean the bowl",    "mdi:bowl-outline",        "info"],
  housing_due:     ["Clean the housing", "mdi:spray-bottle","info"],
};

const PET_KEYS = {
  eating_visits_today:  "Feeder Visits Today",
  eating_time_today:    "Eating Time Today",
  last_eating:          "Last Meal Visit",
  last_eating_duration: "Last Meal Visit Duration",
};

const DAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const FRACTIONS = { "1/12": "1/12", "1/6": "⅙", "1/4": "¼", "1/3": "⅓", "5/12": "5/12", "1/2": "½",
                    "7/12": "7/12", "2/3": "⅔", "3/4": "¾", "5/6": "⅚", "11/12": "11/12" };

const DEFAULTS = {
  show_schedule: true,
  show_pets: true,
  show_alerts: true,
  show_open_door: true,
  confirm_feed: true,
  portion_display: "both",
  portions_per_cup: 12,
};

/* ── Small helpers ─────────────────────────────────────────────────────── */

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const isOn = (st) => st && st.state === "on";
const bad = (st) => !st || st.state === "unavailable" || st.state === "unknown" || st.state === "";

function gcd(a, b) { return b ? gcd(b, a % b) : a; }

function cups(portions, perCup) {
  if (!perCup || !Number.isFinite(portions) || portions <= 0) return "";
  const whole = Math.floor(portions / perCup);
  const rest = portions % perCup;
  let frac = "";
  if (rest) {
    const g = gcd(rest, perCup);
    const key = `${rest / g}/${perCup / g}`;
    frac = FRACTIONS[key] || key;
  }
  if (!whole) return `${frac} cup`;
  return `${whole}${frac ? " " + frac : ""} cup${whole > 1 || frac ? "s" : ""}`;
}

function duration(seconds) {
  const s = Math.round(Number(seconds));
  if (!Number.isFinite(s) || s < 0) return "–";
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/* ── The card ──────────────────────────────────────────────────────────── */

class PetlibroFeederCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._ui = { armed: false, busy: false, pending: null, toast: "", error: "" };
    this._sig = "";
    this.shadowRoot.addEventListener("click", (ev) => this._onClick(ev));
  }

  /* ── Lovelace API ── */

  static getConfigForm() {
    return {
      schema: [
        {
          name: "device",
          required: true,
          selector: { device: { filter: [
            { manufacturer: "PetLibro", model: "One RFID Smart Feeder" },
            { manufacturer: "PetLibro", model: "Granary Smart Feeder" },
          ] } },
        },
        { name: "name", selector: { text: {} } },
        {
          type: "grid", name: "", schema: [
            { name: "show_schedule", selector: { boolean: {} } },
            { name: "show_pets", selector: { boolean: {} } },
            { name: "show_alerts", selector: { boolean: {} } },
            { name: "show_open_door", selector: { boolean: {} } },
            { name: "confirm_feed", selector: { boolean: {} } },
          ],
        },
        {
          name: "pets",
          selector: { device: { multiple: true, filter: { manufacturer: "Petlibro Local", model: "Pet" } } },
        },
        {
          type: "grid", name: "", schema: [
            {
              name: "portion_display",
              selector: { select: { mode: "dropdown", options: [
                { value: "both", label: "Portions and cups" },
                { value: "portions_grams", label: "Portions and grams" },
                { value: "all", label: "Portions, cups and grams" },
                { value: "portions", label: "Portions only" },
                { value: "cups", label: "Cups only" },
                { value: "grams", label: "Grams only" },
              ] } },
            },
            { name: "portions_per_cup", selector: { number: { min: 1, max: 48, mode: "box" } } },
            { name: "grams_per_portion", selector: { number: { min: 0.1, max: 100, step: 0.1, mode: "box", unit_of_measurement: "g" } } },
          ],
        },
      ],
      computeLabel: (s) => ({
        device: "Feeder",
        name: "Title (optional)",
        show_schedule: "Show schedule",
        show_pets: "Show pets",
        show_alerts: "Show alerts",
        show_open_door: "Show open door button",
        confirm_feed: "Confirm before feeding",
        pets: "Pets (empty = every pet with meal tracking)",
        portion_display: "Amounts",
        portions_per_cup: "Portions per cup",
        grams_per_portion: "Grams per portion",
      }[s.name]),
      computeHelper: (s) => ({
        portions_per_cup: "One RFID: 12 (1 portion ≈ 1/12 cup)",
        grams_per_portion: "Depends on your food. Weigh it with the add-on's Feed calibration (Maintenance tab) and enter the result",
      }[s.name]),
    };
  }

  static getStubConfig(hass) {
    const dev = Object.values(hass?.devices || {}).find(
      (d) => d.manufacturer === "PetLibro" && /Feeder/.test(d.model || ""));
    return { device: dev ? dev.id : "" };
  }

  setConfig(config) {
    if (!config) throw new Error("Invalid configuration");
    this._config = { ...DEFAULTS, ...config };
    this._sig = "";
    if (this._hass) this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._config) return;
    this._resolve();
    const sig = this._signature();
    if (sig !== this._sig) {
      this._sig = sig;
      this._render();
    }
  }

  getCardSize() {
    return 4 + (this._plans?.length || 0) + (this._pets?.length || 0);
  }

  getGridOptions() {
    return { columns: 12, min_columns: 6, rows: "auto" };
  }

  connectedCallback() {
    this._tick = setInterval(() => this._render(), 30000);
  }

  disconnectedCallback() {
    clearInterval(this._tick);
    clearTimeout(this._armTimer);
    clearTimeout(this._toastTimer);
  }

  /* ── Entity discovery ── */

  _deviceEntities(deviceId) {
    return Object.values(this._hass.entities || {}).filter((e) => e.device_id === deviceId);
  }

  _resolve() {
    const hass = this._hass;
    const devId = this._config.device;
    if (this._resolvedFor === devId && this._resolvedCount === Object.keys(hass.entities || {}).length) return;
    this._resolvedFor = devId;
    this._resolvedCount = Object.keys(hass.entities || {}).length;

    const ents = this._deviceEntities(devId).map((e) => e.entity_id);
    const friendly = (id) => hass.states[id]?.attributes?.friendly_name || "";
    const find = (domain, key, name) =>
      ents.find((id) => new RegExp(`^${domain}\\.petlibro_[a-z0-9]+_${key}$`).test(id)) ||
      ents.find((id) => id.startsWith(domain + ".") && id.endsWith("_" + key)) ||
      (name && ents.find((id) => id.startsWith(domain + ".") && friendly(id).endsWith(name)));

    this._e = {};
    for (const [key, [domain, name]] of Object.entries(KEYS)) this._e[key] = find(domain, key, name);
    this._alerts = {};
    for (const [key, [name]] of Object.entries(ALERTS)) {
      const id = find("binary_sensor", key, null);
      if (id) this._alerts[key] = id;
    }

    // Feeding plans: switch.petlibro_<serial>_plan_<id>_enabled / _skip
    const plans = {};
    for (const id of ents) {
      const m = id.match(/^switch\..*_plan_([a-z0-9_-]+?)_(enabled|skip)$/);
      if (m) (plans[m[1]] ||= {})[m[2]] = id;
    }
    // Fallback for renamed ids: Enabled switches carry a plan_id attribute
    for (const id of ents) {
      const a = hass.states[id]?.attributes;
      if (!id.startsWith("switch.") || a?.plan_id === undefined) continue;
      if (Object.values(plans).some((p) => p.enabled === id)) continue;
      const base = friendly(id).replace(/ Enabled$/, "");
      const skip = ents.find((x) => x.startsWith("switch.") && friendly(x) === `${base} Skip Next`);
      plans[`x${a.plan_id}`] = { enabled: id, skip };
    }
    this._planIds = Object.values(plans).filter((p) => p.enabled);

    // Pets: their own devices from Petlibro Local
    const wanted = this._config.pets && this._config.pets.length ? this._config.pets : null;
    const petDevs = Object.values(hass.devices || {}).filter((d) =>
      wanted ? wanted.includes(d.id) : d.manufacturer === "Petlibro Local" && d.model === "Pet");
    this._petDefs = petDevs.map((d) => {
      const pe = this._deviceEntities(d.id).map((e) => e.entity_id);
      const e = {};
      for (const [key, name] of Object.entries(PET_KEYS)) {
        e[key] = pe.find((id) => id.startsWith("sensor.") && id.endsWith("_" + key)) ||
                 pe.find((id) => id.startsWith("sensor.") && friendly(id).endsWith(name));
      }
      // Photo: the image entity Petlibro Local adds once the pet has a photo
      e.photo = pe.find((id) => id.startsWith("image.") && id.endsWith("_photo")) ||
                pe.find((id) => id.startsWith("image.") && friendly(id).endsWith("Photo"));
      return { name: d.name_by_user || d.name || "Pet", e };
    }).filter((p) => p.e.eating_visits_today || p.e.last_eating)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  _ids() {
    const ids = [...Object.values(this._e || {}), ...Object.values(this._alerts || {})];
    for (const p of this._planIds || []) ids.push(p.enabled, p.skip);
    for (const p of this._petDefs || []) ids.push(...Object.values(p.e));
    return ids.filter(Boolean);
  }

  _signature() {
    const s = this._hass.states;
    return this._ids().map((id) => {
      const st = s[id];
      return st ? `${st.state}|${st.last_updated}` : "-";
    }).join(";") + `|${this._hass.locale?.language}|${this._hass.themes?.darkMode}`;
  }

  _st(key) { return this._e?.[key] ? this._hass.states[this._e[key]] : undefined; }

  /* ── Formatting ── */

  _tz() {
    const l = this._hass.locale;
    return l?.time_zone === "server" ? this._hass.config?.time_zone : undefined;
  }

  _hour12() {
    const f = this._hass.locale?.time_format;
    if (f === "12") return true;
    if (f === "24") return false;
    return undefined;
  }

  _lang() { return this._hass.locale?.language || this._hass.language || "en"; }

  _fmtTime(date) {
    try {
      return new Intl.DateTimeFormat(this._lang(), {
        hour: "numeric", minute: "2-digit", hour12: this._hour12(), timeZone: this._tz(),
      }).format(date);
    } catch (_) { return date.toLocaleTimeString(); }
  }

  _fmtClock(hhmm) {
    const [h, m] = String(hhmm || "").split(":").map(Number);
    if (!Number.isFinite(h)) return hhmm || "";
    return new Intl.DateTimeFormat(this._lang(), {
      hour: "numeric", minute: "2-digit", hour12: this._hour12(), timeZone: "UTC",
    }).format(new Date(Date.UTC(2000, 0, 1, h, m || 0)));
  }

  _relative(date) {
    const diff = (date.getTime() - Date.now()) / 1000;
    const rtf = new Intl.RelativeTimeFormat(this._lang(), { numeric: "auto" });
    const a = Math.abs(diff);
    if (a < 45) return diff < 0 ? "just now" : "now";
    if (a < 3600) return rtf.format(Math.round(diff / 60), "minute");
    if (a < 86400) return rtf.format(Math.round(diff / 3600), "hour");
    return rtf.format(Math.round(diff / 86400), "day");
  }

  _sameLocalDay(a, b) {
    const f = new Intl.DateTimeFormat("en-CA", { timeZone: this._tz(), year: "numeric", month: "2-digit", day: "2-digit" });
    return f.format(a) === f.format(b);
  }

  // "Skipped today" / "Skipped tomorrow" / "Skipped Wed", like the add-on's
  // Schedule tab. skipped_until is the end of the skipped run's local day (or
  // just after the run, for a skip the add-on adds around a DST change), so
  // the instant before it falls on the day of the run that won't feed.
  _skipLabel(until) {
    const end = until ? new Date(until) : null;
    if (!end || isNaN(end.getTime())) return "Skipping next";
    const day = new Date(end.getTime() - 1);
    const now = new Date();
    if (this._sameLocalDay(day, now)) return "Skipped today";
    if (this._sameLocalDay(day, new Date(now.getTime() + 86400000))) return "Skipped tomorrow";
    return `Skipped ${new Intl.DateTimeFormat(this._lang(), { weekday: "short", timeZone: this._tz() }).format(day)}`;
  }

  _todayAbbr() {
    return new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: this._tz() }).format(new Date());
  }

  _nowMinutes() {
    const p = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: this._tz() })
      .format(new Date()).split(":").map(Number);
    return p[0] * 60 + p[1];
  }

  _grams(n) {
    const g = Number(this._config.grams_per_portion);
    if (!(g > 0) || !Number.isFinite(n) || n <= 0) return "";
    const total = n * g;
    return `${total < 10 ? Math.round(total * 10) / 10 : Math.round(total)} g`;
  }

  // Which units to show: some of "portions", "cups", "grams". A unit that can't be
  // worked out (no grams per portion set) is dropped; portions are the fallback.
  _units() {
    const mode = this._config.portion_display;
    const want = {
      both: ["portions", "cups"], all: ["portions", "cups", "grams"], portions_grams: ["portions", "grams"],
      portions: ["portions"], cups: ["cups"], grams: ["grams"],
    }[mode] || ["portions", "cups"];
    const ok = want.filter((u) => (u === "grams" ? Number(this._config.grams_per_portion) > 0
      : u === "cups" ? Number(this._config.portions_per_cup) > 0 : true));
    return ok.length ? ok : ["portions"];
  }

  _amount(n) {
    const parts = this._units().map((u) =>
      u === "portions" ? `${n} portion${n === 1 ? "" : "s"}`
        : u === "cups" ? cups(n, Number(this._config.portions_per_cup))
        : this._grams(n)).filter(Boolean);
    return parts.join(" · ") || `${n} portion${n === 1 ? "" : "s"}`;
  }

  // The small unit line under the stepper's number
  _stepperUnit(n) {
    const u = this._units();
    if (u.includes("cups") && u.includes("grams")) return `${cups(n, Number(this._config.portions_per_cup))} · ${this._grams(n)}`;
    if (u.includes("cups")) return cups(n, Number(this._config.portions_per_cup));
    if (u.includes("grams")) return this._grams(n);
    return n === 1 ? "portion" : "portions";
  }

  _days(days) {
    if (!days || !days.length) return "Once";
    const set = new Set(days);
    if (set.size === 7) return "Daily";
    if (set.size === 5 && !set.has("Sat") && !set.has("Sun")) return "Weekdays";
    if (set.size === 2 && set.has("Sat") && set.has("Sun")) return "Weekends";
    return DAY_ORDER.filter((d) => set.has(d)).join(" · ");
  }

  /* ── Actions ── */

  _call(domain, service, entity_id, data = {}) {
    return this._hass.callService(domain, service, { entity_id, ...data });
  }

  _moreInfo(entityId) {
    if (!entityId) return;
    this.dispatchEvent(new CustomEvent("hass-more-info", { bubbles: true, composed: true, detail: { entityId } }));
  }

  _portions() {
    if (this._ui.pending !== null) return this._ui.pending;
    const v = Number(this._st("feed_portions")?.state);
    return Number.isFinite(v) ? v : 1;
  }

  _flash(msg, isError = false) {
    this._ui.toast = isError ? "" : msg;
    this._ui.error = isError ? msg : "";
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { this._ui.toast = ""; this._ui.error = ""; this._render(); }, 5000);
    this._render();
  }

  async _onClick(ev) {
    const el = ev.target.closest("[data-action]");
    if (!el || el.disabled) return;
    const action = el.dataset.action;
    const ui = this._ui;

    if (action === "more-info") return this._moreInfo(el.dataset.entity);

    if (action === "step") {
      const num = this._st("feed_portions");
      const min = Number(num?.attributes?.min ?? 1);
      const max = Number(num?.attributes?.max ?? 12);
      ui.pending = Math.min(max, Math.max(min, this._portions() + Number(el.dataset.delta)));
      ui.armed = false;
      clearTimeout(this._stepTimer);
      this._stepTimer = setTimeout(() => this._commitPortions(), 900);
      return this._render();
    }

    if (action === "feed") {
      if (this._config.confirm_feed && !ui.armed) {
        ui.armed = true;
        clearTimeout(this._armTimer);
        this._armTimer = setTimeout(() => { ui.armed = false; this._render(); }, 4000);
        return this._render();
      }
      ui.armed = false;
      clearTimeout(this._armTimer);
      const n = this._portions();
      ui.busy = true;
      this._render();
      try {
        await this._commitPortions();
        await this._call("button", "press", this._e.feed_now);
        this._flash(`Dispensing ${this._amount(n)}`);
      } catch (e) {
        this._flash(`Feed failed: ${e.message || e}`, true);
      } finally {
        ui.busy = false;
        this._render();
      }
      return;
    }

    if (action === "door") {
      try {
        await this._call("button", "press", this._e.open_door);
        this._flash("Opening the food door");
      } catch (e) { this._flash(`Couldn't open the door: ${e.message || e}`, true); }
      return;
    }

    if (action === "plan-enable" || action === "plan-skip") {
      const id = el.dataset.entity;
      const on = isOn(this._hass.states[id]);
      try {
        await this._call("switch", on ? "turn_off" : "turn_on", id);
      } catch (e) { this._flash(`Couldn't update the schedule: ${e.message || e}`, true); }
    }
  }

  async _commitPortions() {
    clearTimeout(this._stepTimer);
    const ui = this._ui;
    if (ui.pending === null) return;
    const value = ui.pending;
    const current = Number(this._st("feed_portions")?.state);
    if (current !== value && this._e.feed_portions) {
      await this._call("number", "set_value", this._e.feed_portions, { value });
    }
    ui.pending = null;
  }

  /* ── Rendering ── */

  _render() {
    if (!this._config || !this._hass) return;
    const hass = this._hass;
    const cfg = this._config;
    const dev = hass.devices?.[cfg.device];

    if (!cfg.device || !dev) {
      this.shadowRoot.innerHTML = `<style>${STYLE}</style><ha-card><div class="empty">
        <ha-icon icon="mdi:bowl-mix-outline"></ha-icon>
        <div>${cfg.device ? "That feeder wasn't found." : "Pick a Petlibro feeder in the card editor."}</div>
        <div class="sub">Needs the Petlibro Local add-on with Home Assistant discovery.</div></div></ha-card>`;
      return;
    }

    this._computePlans();
    const title = cfg.name || dev.name_by_user || dev.name || "Feeder";
    const feedSt = this._st("feed_now");
    const offline = !feedSt || feedSt.state === "unavailable";

    this.shadowRoot.innerHTML = `<style>${STYLE}</style>
      <ha-card class="${offline ? "offline" : ""}">
        ${this._header(title, dev, offline)}
        ${offline ? `<div class="banner"><ha-icon icon="mdi:wifi-off"></ha-icon>Feeder is offline. Commands won't reach it until it reconnects to the broker.</div>` : ""}
        ${cfg.show_alerts ? this._alertsHtml() : ""}
        ${this._statsHtml()}
        ${this._controlsHtml(offline)}
        ${cfg.show_schedule ? this._scheduleHtml(offline) : ""}
        ${cfg.show_pets ? this._petsHtml() : ""}
        ${this._ui.toast ? `<div class="toast ok"><ha-icon icon="mdi:check-circle"></ha-icon>${esc(this._ui.toast)}</div>` : ""}
        ${this._ui.error ? `<div class="toast err"><ha-icon icon="mdi:alert-circle"></ha-icon>${esc(this._ui.error)}</div>` : ""}
      </ha-card>`;
  }

  _header(title, dev, offline) {
    const batt = this._st("battery");
    const ac = this._st("on_ac_power");
    const rssi = this._st("rssi");
    const door = this._st("door");
    const chips = [];

    if (door && !bad(door)) {
      chips.push(`<button class="chip ${isOn(door) ? "warn" : ""}" data-action="more-info" data-entity="${this._e.door}" title="Food door">
        <ha-icon icon="${isOn(door) ? "mdi:door-open" : "mdi:door-closed"}"></ha-icon>${isOn(door) ? "Open" : "Closed"}</button>`);
    }
    if (ac && !bad(ac) && !isOn(ac)) {
      const pct = batt && !bad(batt) ? `${Math.round(Number(batt.state))}%` : "Battery";
      const raw = Math.round(Number(batt?.state) / 10) * 10;
      const icon = !Number.isFinite(raw) ? "mdi:battery-alert" : raw >= 100 ? "mdi:battery" : `mdi:battery-${Math.max(10, raw)}`;
      chips.push(`<button class="chip warn" data-action="more-info" data-entity="${this._e.battery || this._e.on_ac_power}" title="Running on backup battery">
        <ha-icon icon="${icon}"></ha-icon>${pct}</button>`);
    } else if (ac && isOn(ac)) {
      chips.push(`<button class="chip" data-action="more-info" data-entity="${this._e.battery || this._e.on_ac_power}" title="On AC power${batt && !bad(batt) ? `, backup ${Math.round(Number(batt.state))}%` : ""}">
        <ha-icon icon="mdi:power-plug"></ha-icon></button>`);
    }
    if (rssi && !bad(rssi)) {
      const v = Number(rssi.state);
      const bars = v >= -55 ? 4 : v >= -67 ? 3 : v >= -75 ? 2 : 1;
      chips.push(`<button class="chip" data-action="more-info" data-entity="${this._e.rssi}" title="Wi-Fi ${v} dBm">
        <ha-icon icon="mdi:wifi-strength-${bars}"></ha-icon></button>`);
    }

    return `<div class="header">
      <div class="badge"><ha-icon icon="mdi:bowl-mix"></ha-icon></div>
      <div class="titles">
        <div class="title">${esc(title)}</div>
        <div class="model"><span class="dot ${offline ? "off" : "on"}"></span>${offline ? "Offline" : esc(dev.model || "Petlibro feeder")}</div>
      </div>
      <div class="chips">${chips.join("")}</div>
    </div>`;
  }

  _alertsHtml() {
    const active = Object.entries(this._alerts || {})
      .filter(([, id]) => isOn(this._hass.states[id]))
      .map(([key, id]) => {
        const [label, icon, level] = ALERTS[key];
        return `<button class="alert ${level}" data-action="more-info" data-entity="${id}">
          <ha-icon icon="${icon}"></ha-icon>${label}</button>`;
      });
    return active.length ? `<div class="alerts">${active.join("")}</div>` : "";
  }

  _statsHtml() {
    const last = this._st("last_fed");
    const next = this._st("next_meal");
    const result = this._st("last_feed_result");

    let lastMain = "–", lastSub = "No feeding yet";
    if (last && !bad(last)) {
      const d = new Date(last.state);
      lastMain = this._relative(d);
      lastSub = this._sameLocalDay(d, new Date()) ? `Today at ${this._fmtTime(d)}` : this._fmtTime(d);
      const r = result?.attributes;
      if (r && Number.isInteger(r.portions_dispensed) && r.portions_dispensed > 0) {
        lastSub += ` · ${this._amount(r.portions_dispensed)}`;
      }
    }
    let resultChip = "";
    if (result && !bad(result) && result.state !== "OK") {
      const cls = result.state === "Busy" ? "warning" : "error";
      const a = result.attributes || {};
      const detail = result.state === "Short" && Number.isInteger(a.portions_requested)
        ? ` ${a.portions_dispensed ?? 0}/${a.portions_requested}` : "";
      resultChip = `<span class="pill ${cls}">${esc(result.state + detail)}</span>`;
    }

    let nextMain = "None", nextSub = "No meal scheduled";
    if (next && !bad(next)) {
      const d = new Date(next.state);
      nextMain = this._fmtTime(d);
      nextSub = `${this._sameLocalDay(d, new Date()) ? "Today" : new Intl.DateTimeFormat(this._lang(), { weekday: "long", timeZone: this._tz() }).format(d)} · ${this._relative(d)}`;
      const plan = this._planFor(d);
      if (Number.isFinite(plan?.portions)) nextSub += ` · ${this._amount(plan.portions)}`;
    }

    return `<div class="stats">
      <button class="stat" data-action="more-info" data-entity="${this._e.last_fed || ""}">
        <div class="label"><ha-icon icon="mdi:history"></ha-icon>Last fed ${resultChip}</div>
        <div class="value">${esc(lastMain)}</div>
        <div class="sub">${esc(lastSub)}</div>
      </button>
      <button class="stat" data-action="more-info" data-entity="${this._e.next_meal || ""}">
        <div class="label"><ha-icon icon="mdi:clock-outline"></ha-icon>Next meal</div>
        <div class="value">${esc(nextMain)}</div>
        <div class="sub">${esc(nextSub)}</div>
      </button>
    </div>`;
  }

  _planFor(date) {
    return this._plans?.find((p) => p.next && Math.abs(new Date(p.next) - date) < 60000);
  }

  _controlsHtml(offline) {
    if (!this._e.feed_now) return "";
    const ui = this._ui;
    const num = this._st("feed_portions");
    const n = this._portions();
    const min = Number(num?.attributes?.min ?? 1);
    const max = Number(num?.attributes?.max ?? 12);
    const label = ui.busy ? "Sending…" : ui.armed ? `Tap again to feed ${n}` : "Feed now";

    return `<div class="controls">
      ${this._e.feed_portions ? `<div class="stepper" title="Feed Now portions">
        <button class="round" data-action="step" data-delta="-1" ${n <= min || offline ? "disabled" : ""} aria-label="Fewer portions"><ha-icon icon="mdi:minus"></ha-icon></button>
        <div class="count"><span class="n">${n}</span><span class="u">${esc(this._stepperUnit(n))}</span></div>
        <button class="round" data-action="step" data-delta="1" ${n >= max || offline ? "disabled" : ""} aria-label="More portions"><ha-icon icon="mdi:plus"></ha-icon></button>
      </div>` : ""}
      <button class="feed ${ui.armed ? "armed" : ""}" data-action="feed" ${offline || ui.busy ? "disabled" : ""}>
        <ha-icon icon="${ui.armed ? "mdi:gesture-tap" : "mdi:grain"}"></ha-icon><span>${esc(label)}</span>
      </button>
      ${this._config.show_open_door && this._e.open_door ? `<button class="round ghost" data-action="door" ${offline ? "disabled" : ""} title="Open the food door" aria-label="Open the food door"><ha-icon icon="mdi:door-open"></ha-icon></button>` : ""}
    </div>`;
  }

  _computePlans() {
    const s = this._hass.states;
    this._plans = (this._planIds || []).map((p) => {
      const en = s[p.enabled];
      const sk = p.skip ? s[p.skip] : undefined;
      const a = en?.attributes || {};
      const [h, m] = String(a.time || "").split(":").map(Number);
      return {
        enabledId: p.enabled,
        skipId: p.skip,
        time: a.time,
        minutes: Number.isFinite(h) ? h * 60 + (m || 0) : 9999,
        days: a.days || [],
        portions: Number(a.portions),
        enabled: isOn(en),
        skipped: isOn(sk) || a.skipped === true,
        skipUntil: a.skipped_until,
        next: a.next_feeding,
        paused: a.schedules_paused === true,
        unavailable: !en || en.state === "unavailable",
      };
    }).sort((x, y) => x.minutes - y.minutes);
  }

  _scheduleHtml(offline) {
    const today = this._todayAbbr();
    const nowMin = this._nowMinutes();
    const next = this._st("next_meal");
    const nextTs = next && !bad(next) ? new Date(next.state).getTime() : null;

    if (!this._plans.length) {
      return `<div class="section"><div class="section-title"><ha-icon icon="mdi:calendar-clock"></ha-icon>Schedule</div>
        <div class="muted pad">No feeding plans yet. Add them in the Petlibro Local add-on's Schedule tab.</div></div>`;
    }

    const paused = this._plans.some((p) => p.paused);
    const rows = this._plans.map((p) => {
      const runsToday = !p.days.length || p.days.includes(today);
      const past = runsToday && p.minutes <= nowMin;
      const isNext = nextTs && p.next && Math.abs(new Date(p.next).getTime() - nextTs) < 60000;
      let status = "";
      if (!p.enabled) status = `<span class="pill">Off</span>`;
      else if (p.skipped) status = `<span class="pill warning">${esc(this._skipLabel(p.skipUntil))}</span>`;
      else if (isNext) status = `<span class="pill accent">Next</span>`;
      else if (past) status = `<span class="pill done">Done today</span>`;
      else if (!runsToday) status = `<span class="pill">Not today</span>`;

      const dis = offline || p.unavailable ? "disabled" : "";
      return `<div class="plan ${p.enabled ? "" : "disabled"} ${isNext ? "next" : ""}">
        <div class="when">
          <div class="time">${esc(this._fmtClock(p.time))}</div>
          <div class="days">${esc(this._days(p.days))}</div>
        </div>
        <div class="what">
          <div class="amount">${Number.isFinite(p.portions) ? esc(this._amount(p.portions)) : ""}</div>
          <div>${status}</div>
        </div>
        ${p.skipId && p.enabled ? `<button class="round small ${p.skipped ? "on" : "ghost"}" data-action="plan-skip" data-entity="${p.skipId}" ${dis}
            title="${p.skipped ? "Undo skip" : "Skip the next feeding"}" aria-label="${p.skipped ? "Undo skip" : "Skip next"}">
            <ha-icon icon="${p.skipped ? "mdi:undo-variant" : "mdi:skip-next"}"></ha-icon></button>` : `<span class="spacer"></span>`}
        <button class="toggle ${p.enabled ? "on" : ""}" role="switch" aria-checked="${p.enabled}" data-action="plan-enable"
          data-entity="${p.enabledId}" ${dis} aria-label="${p.enabled ? "Turn this plan off" : "Turn this plan on"}"><span class="knob"></span></button>
      </div>`;
    });

    return `<div class="section">
      <div class="section-title"><ha-icon icon="mdi:calendar-clock"></ha-icon>Schedule
        ${paused ? `<span class="pill warning">All schedules paused</span>` : ""}</div>
      <div class="plans">${rows.join("")}</div>
    </div>`;
  }

  _petsHtml() {
    const pets = this._petDefs || [];
    this._pets = pets;
    if (!pets.length) return "";
    const s = this._hass.states;
    const rows = pets.map((p) => {
      const visits = s[p.e.eating_visits_today];
      const time = s[p.e.eating_time_today];
      const last = s[p.e.last_eating];
      const lastDur = s[p.e.last_eating_duration];
      const v = visits && !bad(visits) ? Number(visits.state) : null;
      let lastTxt = "No visits yet";
      if (last && !bad(last)) {
        lastTxt = `Last ate ${this._relative(new Date(last.state))}`;
        if (lastDur && !bad(lastDur)) lastTxt += ` for ${duration(lastDur.state)}`;
      }
      const ateToday = v !== null && v > 0;
      const photo = s[p.e.photo];
      const pic = photo && !bad(photo) ? photo.attributes?.entity_picture : "";
      return `<button class="pet" data-action="more-info" data-entity="${p.e.last_eating || p.e.eating_visits_today}">
        <div class="avatar ${ateToday ? "" : "hungry"} ${pic ? "photo" : ""}">${esc(p.name.charAt(0).toUpperCase())}${pic
          ? `<img src="${esc(pic)}" alt="" onerror="this.parentNode.classList.remove('photo');this.remove()">` : ""}</div>
        <div class="pet-main">
          <div class="pet-name">${esc(p.name)}</div>
          <div class="sub">${esc(lastTxt)}</div>
        </div>
        <div class="pet-stats">
          <div class="big">${v === null ? "–" : v}<span> visit${v === 1 ? "" : "s"}</span></div>
          <div class="sub">${time && !bad(time) ? `${duration(time.state)} today` : ""}</div>
        </div>
      </button>`;
    });
    return `<div class="section">
      <div class="section-title"><ha-icon icon="mdi:paw"></ha-icon>Today</div>
      <div class="pets">${rows.join("")}</div>
    </div>`;
  }
}

/* ── Styles ────────────────────────────────────────────────────────────── */

const STYLE = `
:host {
  --pf-accent: var(--petlibro-accent-color, var(--primary-color, #03a9f4));
  --pf-radius: var(--ha-card-border-radius, 12px);
  --pf-tile: var(--secondary-background-color, rgba(127,127,127,.08));
  --pf-text: var(--primary-text-color, #212121);
  --pf-muted: var(--secondary-text-color, #727272);
  --pf-divider: var(--divider-color, rgba(127,127,127,.2));
  --pf-error: var(--error-color, #db4437);
  --pf-warning: var(--warning-color, #ffa600);
  --pf-success: var(--success-color, #43a047);
}
ha-card { container-type: inline-size; padding: 16px; display: flex; flex-direction: column; gap: 14px; overflow: hidden; }
button { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; text-align: inherit; }
button:disabled { cursor: default; opacity: .45; }
button:focus-visible { outline: 2px solid var(--pf-accent); outline-offset: 2px; }
ha-icon { --mdc-icon-size: 18px; display: inline-flex; }

.header { display: flex; align-items: center; gap: 12px; }
.badge { width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center; flex: none;
  background: color-mix(in srgb, var(--pf-accent) 16%, transparent); color: var(--pf-accent); }
.badge ha-icon { --mdc-icon-size: 24px; }
.titles { flex: 1; min-width: 0; }
.title { font-size: 1.15em; font-weight: 600; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.model { color: var(--pf-muted); font-size: .85em; display: flex; align-items: center; gap: 6px; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--pf-success); }
.dot.off { background: var(--pf-error); }
.chips { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.chip { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 8px; border-radius: 14px;
  background: var(--pf-tile); color: var(--pf-muted); font-size: .8em; font-weight: 500; }
.chip ha-icon { --mdc-icon-size: 16px; }
.chip.warn { color: var(--pf-warning); background: color-mix(in srgb, var(--pf-warning) 14%, transparent); }

.banner { display: flex; gap: 8px; align-items: center; padding: 10px 12px; border-radius: 10px; font-size: .9em;
  background: color-mix(in srgb, var(--pf-error) 12%, transparent); color: var(--pf-error); }

.alerts { display: flex; flex-wrap: wrap; gap: 6px; }
.alert { display: inline-flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 8px; font-size: .85em; font-weight: 500; }
.alert ha-icon { --mdc-icon-size: 16px; }
.alert.error { color: var(--pf-error); background: color-mix(in srgb, var(--pf-error) 13%, transparent); }
.alert.warning { color: var(--pf-warning); background: color-mix(in srgb, var(--pf-warning) 15%, transparent); }
.alert.info { color: var(--pf-accent); background: color-mix(in srgb, var(--pf-accent) 12%, transparent); }

.stats { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.stat { background: var(--pf-tile); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.label { display: flex; align-items: center; gap: 6px; color: var(--pf-muted); font-size: .8em; font-weight: 500; text-transform: uppercase; letter-spacing: .04em; }
.label ha-icon { --mdc-icon-size: 15px; }
.value { font-size: 1.45em; font-weight: 600; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sub { color: var(--pf-muted); font-size: .82em; line-height: 1.35; }

.controls { display: flex; align-items: center; gap: 10px; }
.stepper { display: flex; align-items: center; gap: 4px; background: var(--pf-tile); border-radius: 26px; padding: 4px; }
.count { min-width: 66px; display: flex; flex-direction: column; align-items: center; line-height: 1.1; }
.count .n { font-size: 1.3em; font-weight: 700; }
.count .u { font-size: .72em; color: var(--pf-muted); white-space: nowrap; }
.round { width: 40px; height: 40px; flex: none; border-radius: 50%; display: grid; place-items: center;
  background: var(--card-background-color, #fff); color: var(--pf-text); box-shadow: 0 0 0 1px var(--pf-divider) inset; }
.round.ghost { background: var(--pf-tile); box-shadow: none; }
.round.small { width: 34px; height: 34px; }
.round.small ha-icon { --mdc-icon-size: 17px; }
.round.on { background: color-mix(in srgb, var(--pf-warning) 18%, transparent); color: var(--pf-warning); box-shadow: none; }
.feed { flex: 1; height: 48px; border-radius: 24px; display: flex; align-items: center; justify-content: center; gap: 8px;
  background: var(--pf-accent); color: var(--text-primary-color, #fff); font-weight: 600; font-size: 1em;
  transition: background .2s, transform .1s; min-width: 0; }
.feed span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.feed:not(:disabled):active { transform: scale(.98); }
.feed.armed { background: var(--pf-warning); animation: pulse 1s ease-in-out infinite; }
@keyframes pulse { 50% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--pf-warning) 25%, transparent); } }

.section { display: flex; flex-direction: column; gap: 8px; }
.section-title { display: flex; align-items: center; gap: 6px; color: var(--pf-muted); font-size: .8em; font-weight: 600;
  text-transform: uppercase; letter-spacing: .05em; padding-top: 2px; border-top: 1px solid var(--pf-divider); padding-top: 12px; }
.section-title ha-icon { --mdc-icon-size: 16px; }
.section-title .pill { margin-left: auto; text-transform: none; letter-spacing: 0; }

.plans { display: flex; flex-direction: column; gap: 6px; }
.plan { display: flex; align-items: center; gap: 12px; padding: 8px 8px 8px 12px; border-radius: 12px; background: var(--pf-tile);
  border: 1px solid transparent; }
.plan.next { border-color: color-mix(in srgb, var(--pf-accent) 55%, transparent); background: color-mix(in srgb, var(--pf-accent) 8%, var(--pf-tile)); }
.plan.disabled .when, .plan.disabled .amount { opacity: .5; }
.when { width: 78px; flex: none; }
.time { font-weight: 600; font-size: 1.02em; }
.days { color: var(--pf-muted); font-size: .76em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.what { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; align-items: flex-start; }
.amount { font-size: .9em; }
.spacer { width: 34px; flex: none; }

.pill { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 10px; font-size: .72em; font-weight: 600;
  background: var(--pf-divider); color: var(--pf-muted); white-space: nowrap; text-transform: none; letter-spacing: 0; }
.pill.accent { background: var(--pf-accent); color: var(--text-primary-color, #fff); }
.pill.done { background: color-mix(in srgb, var(--pf-success) 16%, transparent); color: var(--pf-success); }
.pill.warning { background: color-mix(in srgb, var(--pf-warning) 18%, transparent); color: var(--pf-warning); }
.pill.error { background: color-mix(in srgb, var(--pf-error) 16%, transparent); color: var(--pf-error); }

.toggle { position: relative; width: 40px; height: 24px; flex: none; border-radius: 12px; background: var(--pf-divider); transition: background .2s; }
.toggle .knob { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff;
  box-shadow: 0 1px 3px rgba(0,0,0,.3); transition: transform .2s; }
.toggle.on { background: var(--pf-accent); }
.toggle.on .knob { transform: translateX(16px); }

.pets { display: flex; flex-direction: column; gap: 6px; }
.pet { display: flex; align-items: center; gap: 12px; padding: 8px 12px 8px 8px; border-radius: 12px; background: var(--pf-tile); }
.avatar { width: 36px; height: 36px; border-radius: 50%; flex: none; display: grid; place-items: center; font-weight: 700;
  background: color-mix(in srgb, var(--pf-success) 18%, transparent); color: var(--pf-success); }
.avatar { position: relative; overflow: hidden; }
.avatar img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.avatar.photo.hungry { box-shadow: 0 0 0 2px var(--pf-warning); overflow: visible; }
.avatar.photo.hungry img { border-radius: 50%; }
.avatar.hungry { background: color-mix(in srgb, var(--pf-warning) 18%, transparent); color: var(--pf-warning); }
.pet-main { flex: 1; min-width: 0; }
.pet-name { font-weight: 600; }
.pet-stats { text-align: right; }
.big { font-weight: 700; font-size: 1.1em; }
.big span { font-weight: 400; font-size: .75em; color: var(--pf-muted); }

.toast { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-radius: 10px; font-size: .88em; }
.toast.ok { color: var(--pf-success); background: color-mix(in srgb, var(--pf-success) 12%, transparent); }
.toast.err { color: var(--pf-error); background: color-mix(in srgb, var(--pf-error) 12%, transparent); }
.muted { color: var(--pf-muted); font-size: .9em; }
.pad { padding: 4px 2px; }
.empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 24px 8px; text-align: center; color: var(--pf-muted); }
.empty ha-icon { --mdc-icon-size: 36px; color: var(--pf-accent); }
ha-card.offline .stats, ha-card.offline .plans { opacity: .6; }

@container (max-width: 380px) {
  .controls { flex-wrap: wrap; }
  .feed { order: 3; flex-basis: 100%; }
  .stepper { flex: 1; justify-content: space-between; }
}
`;

if (!customElements.get(CARD_TAG)) customElements.define(CARD_TAG, PetlibroFeederCard);

window.customCards = window.customCards || [];
if (!window.customCards.some((c) => c.type === CARD_TAG)) {
  window.customCards.push({
    type: CARD_TAG,
    name: "Petlibro Feeder Card",
    description: "Feed now, schedules and pet meal tracking for a Petlibro One RFID feeder (Petlibro Local add-on).",
    preview: true,
    documentationURL: "https://github.com/gabesipes/petlibro-feeder-card",
  });
}
