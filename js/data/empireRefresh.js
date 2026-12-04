/**
 * Gentle background refresh for the Empire Manager, so it can open with current data.
 *
 *  - starts by itself when the game page loads (after a random 20-60 s, so it never competes with the game's
 *    own loading), not when the Empire Manager is opened; opening it only brings a pending start forward
 *  - runs only while this game tab is visible and the setting is on (Options: empire_bg_refresh)
 *  - refreshes only what is older than the interval (empire_bg_refresh_interval, minutes), oldest first;
 *    views the player opens meanwhile are captured passively and count as fresh
 *  - one read-only view request at a time through the shared queue, 1.5-4 s random pause between them,
 *    and only after the game itself has been quiet for a few seconds (the player or another open tab may be acting)
 *  - military / spy data is refreshed only for sections that were loaded at least once
 *  - a failed item is not retried before the next interval
 *  - one tab per world does the work (short lease in chrome.storage), other tabs get the results via the cache
 */
import Event from '../helper/event.js';
import Options from '../helper/options.js';
import HttpClient from '../helper/httpClient.js';
import { gameIdleFor, lastGameActivity } from '../helper/gameActivity.js';
import * as EmpireCache from './empireCache.js';
import {
    Relationship, getLocations, getGarrison, loadGarrison, getProduction, loadProduction,
    getMovements, loadMovements, getCombats, loadCombats, gameRequest
} from './militaryOverview.js';
import { hideoutCities, getHideout, loadHideout } from './espionage.js';

const TICK = 30 * 1000;
const FIRST_MIN = 20 * 1000;
const FIRST_MAX = 60 * 1000;
const SOON_MIN = 3000;
const SOON_MAX = 6000;
const GAP_MIN = 1500;
const GAP_MAX = 4000;
const GAME_IDLE = 4000;
const LEASE_MS = 75 * 1000;

export const events = new Event();

const tabToken = `${_.now()}-${Math.random().toString(36).slice(2)}`;
const attempts = {};        // task key -> last attempt
const cityRefreshes = {};   // cityId -> { p: running promise, background: sent by background refresh }
let started = false;
let firstTickDone = false;
let running = false;
let timer = null;
let palaceReadThisPage = false;
let status = { state: 'idle', left: 0 };

function delay(ms) {
    return new Promise(r => setTimeout(r, ms));
}

export function enabled() {
    return Options.get('empire_bg_refresh') !== false;
}

function canContinue() {
    return enabled() && !document.hidden;
}

function setStatus(state, left = 0) {
    status = { state, left };
    events.emit('status', [status]);
}

export function getStatus() {
    if (!enabled()) {
        return { state: 'off', left: 0 };
    }
    if (document.hidden) {
        return { state: 'paused', left: 0 };
    }

    return !firstTickDone && status.state === 'idle' ? { state: 'waiting', left: 0 } : status;
}

/* ------------------------------------------------------------------ */
/* City overview (resources + buildings)                               */
/* ------------------------------------------------------------------ */

/**
 * Reads a view via the shared queue and hands the response to IkaEasy's normal handlers (navigation 'ajax'),
 * exactly like helper/httpClient.js did, which update resources, buildings, population, government.
 */
function refreshView(params, pace) {
    const startedAt = _.now();
    return gameRequest(params, pace).then((resp) => {
        let raw = resp.raw;
        if (lastGameActivity() >= startedAt) {
            // the game made a newer request meanwhile: don't let our older token replace the page's one
            try {
                const json = JSON.parse(raw);
                json.forEach((c) => {
                    if (Array.isArray(c) && c[0] === 'updateGlobalData' && c[1]) {
                        delete c[1].actionRequest;
                    }
                });
                raw = JSON.stringify(json);
            } catch (e) {}
        }

        HttpClient.httpNotify(`?${$.param(params)}`, 'get', raw);
    });
}

/** Re-reads a city through its town hall view (same request the Resources tab always used). */
export function refreshCity(cityId, pace) {
    cityId = parseInt(cityId);
    const background = !!(pace && pace.gate);
    const running = cityRefreshes[cityId];
    // share a read already on its way, except a background one when the player asks: that may still be
    // waiting for a quiet game, so the player's read goes ahead on its own
    if (running && (background || !running.background)) {
        return running.p;
    }

    const params = { view: 'townHall', cityId, position: 0, backgroundView: 'city', currentCityId: cityId };
    const entry = { background };
    entry.p = refreshView(params, pace).finally(() => {
        if (cityRefreshes[cityId] === entry) {
            delete cityRefreshes[cityId];
        }
    });

    cityRefreshes[cityId] = entry;
    return entry.p;
}

/** Re-reads the capital's palace (government form), if its position is known. */
export function refreshPalace(pace) {
    const capital = Front.ikaeasyData.getCapitalCity();
    const palace = capital && capital.buildings && capital.buildings.palace && capital.buildings.palace[0];
    if (!palace) {
        return Promise.resolve();
    }

    return refreshView({ view: 'palace', cityId: capital.cityId, position: palace.position }, pace);
}

export function isCityRefreshing(cityId) {
    return !!cityRefreshes[parseInt(cityId)];
}

/** The palace (government) is re-read once per page load, by the background loop or the Resources tab. */
export function palaceNeeded() {
    return !palaceReadThisPage;
}

export function markPalaceRead() {
    palaceReadThisPage = true;
}

/** True while a background cycle runs: the Empire Manager then shows cached data marked "updating". */
export function isRefreshing() {
    return running && status.state === 'refreshing';
}

/* ------------------------------------------------------------------ */
/* Tasks                                                               */
/* ------------------------------------------------------------------ */

// Every background request keeps a random 1.5-4 s distance to the previous one (also inside a task with
// several requests) and is only sent while the tab is visible and the game has been quiet for a moment.
async function sendAllowed() {
    while (document.hidden || !gameIdleFor(GAME_IDLE)) {
        await delay(1000);
    }
}

function bgPace() {
    return { gap: _.random(GAP_MIN, GAP_MAX), gate: sendAllowed };
}

function collectTasks() {
    const now = _.now();
    const every = EmpireCache.interval();
    const tasks = [];

    const add = (key, entry, at, run) => {
        if (entry && entry.status === 'loading') {
            return;
        }
        if (attempts[key] && now - attempts[key] < every) {
            return;
        }
        if (!EmpireCache.isStale(at)) {
            return;
        }

        tasks.push({ key, at: at || 0, run });
    };

    Front.ikaeasyData.ownCities.forEach((city) => {
        if (!isCityRefreshing(city.cityId)) {
            add(`city:${city.cityId}`, null, city.get('updatingTime'), () => refreshCity(city.cityId, bgPace()));
        }
    });

    const locations = getLocations();
    if (locations.some(l => getGarrison(l.id))) {
        locations.forEach((loc) => {
            const g = getGarrison(loc.id);
            add(`garrison:${loc.id}`, g, g && g.at, () => loadGarrison(loc, true, bgPace()));
        });
    }

    const own = locations.filter(l => l.relationship === Relationship.OWN);
    if (own.some(l => getProduction(l.id))) {
        own.forEach((loc) => {
            const p = getProduction(loc.id);
            add(`production:${loc.id}`, p, p && !p.partial ? p.at : 0, () => loadProduction(loc.id, true, bgPace()));
        });
    }

    const m = getMovements();
    if (m) {
        add('movements', m, m.at, () => loadMovements(true, bgPace()));
    }

    const c = getCombats();
    if (c) {
        add('combats', c, c.at, () => loadCombats(true, bgPace()));
    }

    const hideouts = hideoutCities().filter(h => h.position !== null);
    if (hideouts.some(h => getHideout(h.id))) {
        hideouts.forEach((h) => {
            const e = getHideout(h.id);
            add(`spy:${h.id}`, e, e && e.at, () => loadHideout(h, true, bgPace()));
        });
    }

    const ordered = _.sortBy(tasks, 'at');

    // once per page, after the stale data (government changes rarely)
    if (palaceNeeded() && !attempts.palace) {
        ordered.push({ key: 'palace', at: now, run: () => { markPalaceRead(); return refreshPalace(bgPace()); } });
    }

    return ordered;
}

/* ------------------------------------------------------------------ */
/* Lease (one working tab per world)                                   */
/* ------------------------------------------------------------------ */

function leaseKey() {
    return EmpireCache.storageKey('empire_refresh_lease');
}

function readLease(key) {
    return new Promise((resolve) => {
        chrome.storage.local.get(key, (res) => {
            try {
                resolve(JSON.parse(res[key]));
            } catch (e) {
                resolve(null);
            }
        });
    });
}

async function takeLease() {
    const key = leaseKey();
    if (!key) {
        return false;
    }

    const lease = await readLease(key);
    if (lease && lease.token !== tabToken && lease.until > _.now()) {
        return false;
    }

    chrome.storage.local.set({ [key]: JSON.stringify({ token: tabToken, until: _.now() + LEASE_MS }) });
    return true;
}

async function releaseLease() {
    const key = leaseKey();
    if (!key) {
        return;
    }

    const lease = await readLease(key);
    if (lease && lease.token === tabToken) {
        chrome.storage.local.set({ [key]: JSON.stringify({ token: tabToken, until: 0 }) });
    }
}

/* ------------------------------------------------------------------ */
/* Loop                                                                */
/* ------------------------------------------------------------------ */

async function waitForQuietGame() {
    for (let i = 0; i < 30; i++) {
        if (!canContinue()) {
            return false;
        }
        if (gameIdleFor(GAME_IDLE)) {
            return true;
        }
        await delay(2000);
    }

    return false;
}

async function runCycle() {
    let tasks = collectTasks();
    let done = 0;

    while (tasks.length) {
        setStatus('refreshing', tasks.length);
        if (!(await waitForQuietGame()) || !(await takeLease())) {
            break;
        }

        // collect again each step: the player may have opened those views meanwhile (passive capture)
        tasks = collectTasks();
        const task = tasks.shift();
        if (!task) {
            break;
        }

        attempts[task.key] = _.now();
        try {
            await task.run();
        } catch (e) {
            console.debug('[IkaEasy] background refresh failed:', task.key, e && e.message);
        }

        done++;
        tasks = collectTasks();
        setStatus('refreshing', tasks.length);
    }

    return done;
}

async function tick() {
    timer = null;
    firstTickDone = true;
    if (running || !canContinue() || !Front.ikaeasyData || !EmpireCache.isReady()) {
        events.emit('status', [getStatus()]);
        schedule(TICK);
        return;
    }

    running = true;
    try {
        if (collectTasks().length && (await takeLease())) {
            await runCycle();
        }
    } catch (e) {
        console.debug('[IkaEasy] background refresh error', e);
    } finally {
        running = false;
        setStatus('idle');
        schedule(TICK);
    }
}

function schedule(ms) {
    if (timer || document.hidden || !started) {
        return;
    }

    timer = setTimeout(tick, ms);
}

function onVisibility() {
    if (document.hidden) {
        clearTimeout(timer);
        timer = null;
        releaseLease();
        events.emit('status', [getStatus()]);
    } else {
        // a page loaded in a background tab still waits the full start delay once it is shown
        schedule(firstTickDone ? _.random(2000, 5000) : _.random(FIRST_MIN, FIRST_MAX));
        events.emit('status', [getStatus()]);
    }
}

/**
 * Starts the loop once per page (called from navigation on page load). The first run waits a random
 * 20-60 s. It does nothing while the setting is off or the tab is hidden.
 */
export function start() {
    if (started) {
        return;
    }

    started = true;
    document.addEventListener('visibilitychange', onVisibility);
    schedule(_.random(FIRST_MIN, FIRST_MAX));
}

/** The Empire Manager was opened: if the first run is still waiting, start it in a few seconds instead. */
export function soon() {
    if (!started || firstTickDone || running || !canContinue()) {
        return;
    }

    clearTimeout(timer);
    timer = null;
    schedule(_.random(SOON_MIN, SOON_MAX));
}

/** Settings changed: re-check soon. */
export function kick() {
    clearTimeout(timer);
    timer = null;
    events.emit('status', [getStatus()]);
    schedule(1000);
}
