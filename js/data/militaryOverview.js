/**
 * Military dashboard data service (read only).
 *
 * Retrieval: plain ajax GET view requests (?view=...&ajax=1) relative to the current
 * origin, so they go through whatever session the page uses (including a page served from localhost).
 * Never sends action requests, never touches cookies.
 *
 * Authoritative sources (no double counting):
 *   stationed   -> view=cityMilitary per own city, view=relatedCities per occupied / deployed city
 *                  (cityMilitary of a city you don't own only answers "access denied")
 *   moving      -> view=militaryAdvisor  (viewScriptParams.militaryAndFleetMovements)
 *   production  -> view=barracks / view=shipyard per own city
 *   battles     -> movements in an engaged state + view=militaryAdvisorCombatList
 *
 * Results are kept in data/empireCache.js (persisted per world) and also taken from the game's own
 * responses when the player opens these views (captureView), so most data is there before the tab is opened.
 *
 * Enable debug logging with: localStorage.setItem('ikaeasy_military_debug', '1')
 */
import { CityType, Military, UnitIds, Buildings } from '../const.js';
import { execute_js, getInt, parseTimeString } from '../utils.js';
import * as EmpireCache from './empireCache.js';
import { lastGameActivity } from '../helper/gameActivity.js';
import { isLocalHost } from './worldIdentity.js';

// Requests the player is waiting for (a Refresh click, an opened tab) are all sent at once, so a refresh takes
// about one server round trip instead of one per city. MAX_PARALLEL only guards against runaway loops.
const MAX_PARALLEL = 30;
// background refresh: one at a time, with its own pauses, and only while none of the player's requests run
const REQUEST_GAP = 400;
const REQUEST_TIMEOUT = 20000;

export const LAND_UNITS = [
    Military.HOPLITE, Military.STEAM_GIANT, Military.SPEARMAN, Military.SWORDSMAN, Military.SLINGER,
    Military.ARCHER, Military.GUNNER, Military.BATTERING_RAM, Military.CATAPULT, Military.MORTAR,
    Military.GYROCOPTER, Military.BALLOON_BOMBADIER, Military.COOK, Military.DOCTOR, Military.SPARTAN
];

export const NAVY_UNITS = [
    Military.RAM_SHIP, Military.FLAME_THROWER, Military.STEAM_RAM, Military.BALLISTA_SHIP,
    Military.CATAPULT_SHIP, Military.MORTAR_SHIP, Military.ROCKET_SHIP, Military.SUBMARINE,
    Military.PADDLE_SPEED_SHIP, Military.BALLOON_CARRIER, Military.TENDER
];

function t(key, params) {
    return LANGUAGE.getLocalizedString(key, params);
}

/** Translated unit name ("unit.<type>" in lang/*.js, English if a language has none). */
export function unitName(type) {
    const name = t(`unit.${type}`);
    return name === `unit.${type}` ? type : name;
}

/**
 * Units IkaEasy has no sprite for are drawn with the game's own CSS classes, exactly like the game does
 * (e.g. the Spartan: <div class="army s319">), so the game's stylesheet supplies the icon.
 */
export const GAME_UNIT_CLASSES = {
    spartan: 'army s319'
};

// Same column order the existing cityMilitary page parser relies on (fallback only).
const CITY_MILITARY_LAND_ORDER = {
    1: Military.HOPLITE, 2: Military.STEAM_GIANT, 3: Military.SPEARMAN, 4: Military.SWORDSMAN,
    5: Military.SLINGER, 6: Military.ARCHER, 7: Military.GUNNER, 8: Military.BATTERING_RAM,
    10: Military.CATAPULT, 11: Military.MORTAR, 12: Military.GYROCOPTER, 13: Military.BALLOON_BOMBADIER,
    14: Military.COOK, 15: Military.DOCTOR, 16: Military.SPARTAN
};
const CITY_MILITARY_NAVY_ORDER = {
    1: Military.FLAME_THROWER, 2: Military.STEAM_RAM, 3: Military.RAM_SHIP, 4: Military.CATAPULT_SHIP,
    5: Military.BALLISTA_SHIP, 6: Military.MORTAR_SHIP, 7: Military.ROCKET_SHIP, 8: Military.SUBMARINE,
    10: Military.PADDLE_SPEED_SHIP, 11: Military.BALLOON_CARRIER, 12: Military.TENDER
};

// labels: "mil.mission_<key>" in lang/*.js
const MISSIONS = {
    deployarmy: { branch: 'land' },
    deploynavy: { branch: 'navy' },
    plunder: { branch: 'land' },
    occupy: { branch: 'land' },
    blockade: { branch: 'navy' },
    defend: { branch: 'land' },
    defend_port: { branch: 'navy' },
    piracyRaid: { branch: 'navy' },
    transport: { branch: 'navy' },
    trade: { branch: 'navy' },
    colonize: { branch: 'navy' }
};

/** Mission name in the current language; the game's own text for missions IkaEasy does not know. */
export function missionLabel(missionKey, missionText) {
    if (MISSIONS[missionKey]) {
        return t(`mil.mission_${missionKey}`);
    }

    return missionText || t('mil.mission_unknown');
}
const CIVILIAN_MISSIONS = ['transport', 'trade', 'colonize'];

const KNOWN_UNITS = new Set([...LAND_UNITS, ...NAVY_UNITS]);

export const Relationship = Object.freeze({
    OWN: 'own',
    OCCUPIED: 'occupied',
    ALLY: 'ally',
    OTHER: 'other'
});

function log(...args) {
    let enabled = false;
    try {
        enabled = localStorage.getItem('ikaeasy_military_debug') === '1';
    } catch (e) {}

    if (enabled) {
        console.debug('[IkaEasy Military]', ...args);
    }
}

function toInt(v) {
    if (typeof v === 'number') {
        return Math.floor(v);
    }

    return getInt(String(v || ''));
}

function isNavyUnit(type) {
    return type.indexOf('ship_') === 0;
}

function unitTypeFromClass(cls) {
    cls = String(cls || '');
    const m = cls.match(/\bs(\d{3})\b/);
    if (m && UnitIds[m[1]]) {
        return UnitIds[m[1]];
    }

    return cls.split(/\s+/).find(t => KNOWN_UNITS.has(t) || t === 'ship_transport') || null;
}

function unitTypeFromElement(el) {
    const nodes = [el, ...el.querySelectorAll('[class]')];
    for (const node of nodes) {
        const type = unitTypeFromClass(node.getAttribute('class'));
        if (type) {
            return type;
        }
    }

    return null;
}

export function emptyUnits() {
    return { land: {}, navy: {} };
}

function addUnit(target, type, cnt) {
    if (!type || !cnt || type === 'ship_transport') {
        return;
    }

    const branch = isNavyUnit(type) ? 'navy' : 'land';
    target[branch][type] = (target[branch][type] || 0) + cnt;
}

export function sumUnits(units) {
    return _.sum(_.values(units.land)) + _.sum(_.values(units.navy));
}

export function relationshipOf(cityId) {
    const city = Front.data.cities[`city_${cityId}`];
    if (!city) {
        return null;
    }

    switch (city.relationship) {
        case CityType.OWN: return Relationship.OWN;
        case CityType.OCCUPATION: return Relationship.OCCUPIED;
        case CityType.DEPLOYMENT: return Relationship.ALLY;
        default: return Relationship.OTHER;
    }
}

/* ------------------------------------------------------------------ */
/* Request layer                                                       */
/* ------------------------------------------------------------------ */

const urgentJobs = [];      // player is waiting: sent at once, in parallel
const backgroundJobs = [];  // background refresh: one at a time, paced and gated
let inFlight = 0;
let backgroundRunning = false;
let wakeUp = null;          // set while background waits; any new request or finished one calls it
let lastRequestAt = 0;

function updateActionRequest(token) {
    // Keep the page in sync exactly like navigation.handle_updateGlobalData does.
    if (typeof token !== 'string' || !/^[A-Za-z0-9]+$/.test(token)) {
        return;
    }

    Front.data.actionRequest = token;
    execute_js(`ikariam.model.actionRequest='${token}';`);
}

// Over plain http (the local game server) Chrome allows 6 connections per host for this tab, shared with the
// game's own clicks and images. Up to PAGE_LANES requests go from the tab; more go through the extension's
// background worker, which has its own connections, alternating 127.0.0.1 / localhost (separate hosts to Chrome).
// That server keeps its own game session, so those requests need no cookies. Gameforge itself uses HTTP/2: no limit.
const PAGE_LANES = 4;
let pageInFlight = 0;
let workerTurn = 0;

function fetchViaPage(query) {
    pageInFlight++;
    return new Promise((resolve, reject) => {
        $.ajax({
            url: `?${query}`,
            type: 'GET',
            dataType: 'text',
            timeout: REQUEST_TIMEOUT,
            success: resolve,
            error: (xhr, status) => reject(new Error(t('mil.err_request', { STATUS: status || xhr.status })))
        });
    }).finally(() => {
        pageInFlight--;
    });
}

function fetchViaWorker(query) {
    const url = new URL(`?${query}`, location.href);
    url.hostname = (workerTurn++ % 2) ? 'localhost' : '127.0.0.1';

    return new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ cmd: 'local_view', url: url.href, timeout: REQUEST_TIMEOUT }, (res) => {
            if (chrome.runtime.lastError || !res) {
                reject(new Error(t('mil.err_request', { STATUS: (chrome.runtime.lastError && chrome.runtime.lastError.message) || 'error' })));
            } else if (!res.ok) {
                reject(new Error(t('mil.err_request', { STATUS: res.status || res.error })));
            } else {
                resolve(res.text);
            }
        });
    });
}

function fetchView(query) {
    if (isLocalHost() && pageInFlight >= PAGE_LANES) {
        return fetchViaWorker(query).catch(() => fetchViaPage(query));   // worker unavailable: still works, slower
    }
    return fetchViaPage(query);
}

function doRequest(params) {
    const query = $.param(_.assign({}, params, { ajax: 1, actionRequest: Front.data.actionRequest }));
    const startedAt = _.now();
    log('request view', params.view, params.cityId ? `city ${params.cityId}` : '');

    return new Promise((resolve, reject) => {
        fetchView(query).then((text) => {
            let json;
            try {
                json = JSON.parse(text);
            } catch (e) {
                reject(new Error(t('mil.err_unexpected')));
                return;
            }

            if (!Array.isArray(json)) {
                reject(new Error(t('mil.err_format')));
                return;
            }

            const commands = {};
            json.forEach((c) => {
                if (Array.isArray(c) && c.length === 2 && typeof c[0] === 'string' && !(c[0] in commands)) {
                    commands[c[0]] = c[1];
                }
            });

            // If the game sent its own request meanwhile, its token is newer than ours: leave it alone.
            const global = commands.updateGlobalData;
            if (global && lastGameActivity() < startedAt) {
                updateActionRequest(global.actionRequest);
            }

            resolve({ raw: text, commands, fetchedAt: _.now(), serverTime: findServerTime(commands) });
        }, reject);
    });
}

// pace: background refresh passes { gap, gate }, where gate() resolves once sending is allowed (tab visible,
// game quiet). Everything else is the player waiting: sent right away, in parallel with the rest.
function request(params, pace = REQUEST_GAP) {
    const job = { params };
    const p = new Promise((resolve, reject) => {
        job.resolve = resolve;
        job.reject = reject;
    });

    if (pace && pace.gate) {
        job.gap = pace.gap;
        job.gate = pace.gate;
        backgroundJobs.push(job);
    } else {
        urgentJobs.push(job);
    }

    pump();
    return p;
}

async function send(job) {
    inFlight++;
    try {
        job.resolve(await doRequest(job.params));
    } catch (e) {
        job.reject(e);
    } finally {
        inFlight--;
        lastRequestAt = _.now();
        pump();
    }
}

function pump() {
    while (urgentJobs.length && inFlight < MAX_PARALLEL) {
        send(urgentJobs.shift());
    }

    wakeUp && wakeUp();
    if (!backgroundRunning && backgroundJobs.length) {
        runBackground();
    }
}

async function runBackground() {
    backgroundRunning = true;

    while (backgroundJobs.length) {
        // never next to the player's requests: wait until they are done, then the pause, then the gate
        if (urgentJobs.length || inFlight) {
            await new Promise(r => { wakeUp = r; });
            wakeUp = null;
            continue;
        }

        const job = backgroundJobs[0];
        const wait = lastRequestAt + job.gap - _.now();
        const arrived = new Promise(r => { wakeUp = r; });
        const ready = (async () => {
            if (wait > 0) {
                await new Promise(r => setTimeout(r, wait));
            }
            await job.gate();
            return true;
        })();
        const isReady = await Promise.race([ready, arrived.then(() => false)]);
        wakeUp = null;
        if (!isReady || urgentJobs.length || inFlight) {
            continue;   // the player asked for something meanwhile: that goes first
        }

        backgroundJobs.shift();
        await send(job);
    }

    backgroundRunning = false;
}

export function findServerTime(commands) {
    const candidates = [commands.updateGlobalData, commands.updateGlobalData && commands.updateGlobalData.headerData];
    for (const c of candidates) {
        if (c && toInt(c.time) > 1e9) {
            return toInt(c.time);
        }
    }

    return null;
}

function serverNowSec() {
    const offset = Front.data.serverTimeOffset;
    if (typeof offset === 'number' && Math.abs(offset) < 86400000) {
        return (_.now() - offset) / 1000;
    }

    return _.now() / 1000;
}

// Converts a server unix timestamp to a local ms timestamp, compensating clock skew.
function serverToLocal(serverTs, serverNow, fetchedAt) {
    if (!serverTs) {
        return null;
    }

    if (serverNow) {
        return fetchedAt + (serverTs - serverNow) * 1000;
    }

    return _.now() + (serverTs - serverNowSec()) * 1000;
}

function changeViewHtml(resp, view) {
    const cv = resp.commands.changeView;
    if (!Array.isArray(cv) || typeof cv[1] !== 'string') {
        throw new Error(t('mil.err_no_content', { VIEW: view }));
    }

    return cv;
}

function parseHtml(html) {
    // DOMParser does not execute scripts or load images.
    return new DOMParser().parseFromString(`<div id="ie-mil-root">${html}</div>`, 'text/html');
}

/* ------------------------------------------------------------------ */
/* Cache                                                               */
/* ------------------------------------------------------------------ */

const cache = EmpireCache.bucket('military', {
    garrison: {},     // cityId -> entry
    production: {},   // cityId -> entry
    movements: null,
    combats: null
});

function fresh(entry) {
    return entry && entry.status === 'ok' && !entry.partial && !EmpireCache.isStale(entry.at);
}

/* ------------------------------------------------------------------ */
/* Locations / stationed units                                         */
/* ------------------------------------------------------------------ */

export function getLocations() {
    const list = [];
    _.each(Front.data.cities, (city, key) => {
        if (key.indexOf('city_') !== 0) {
            return;
        }

        const rel = relationshipOf(city.id);
        if (!rel || city.relationship === CityType.FOREIGN) {
            return;
        }

        list.push({
            id: parseInt(city.id),
            name: city.name,
            coords: city.coords || '',
            relationship: rel
        });
    });

    return list;
}

// strict: both tabs must be present (used for responses we did not request ourselves)
function parseCityMilitary(html, strict = false) {
    return readUnitTables(parseHtml(html), strict);
}

/**
 * Reads the "troops in town" tables (#tabUnits / #tabShips) of a document or element. Units are recognised
 * by their game class (e.g. "army s319" = Spartan), so new or reordered columns are still counted.
 */
export function readUnitTables(doc, strict = false) {
    const units = emptyUnits();
    let found = false;

    if (strict && !(doc.querySelector('#tabUnits') && doc.querySelector('#tabShips'))) {
        throw new Error(t('mil.err_incomplete_table'));
    }

    [['#tabUnits', CITY_MILITARY_LAND_ORDER], ['#tabShips', CITY_MILITARY_NAVY_ORDER]].forEach(([sel, fallbackOrder]) => {
        const tab = doc.querySelector(sel);
        if (!tab) {
            return;
        }

        let tabFound = false;
        tab.querySelectorAll('table.militaryList').forEach((table) => {
            const countRow = table.querySelector('tr.count');
            if (!countRow) {
                return;
            }

            const titleRow = [...table.querySelectorAll('tr')].find(tr => tr !== countRow && unitTypeFromElement(tr));
            if (!titleRow) {
                return;
            }

            const heads = [...titleRow.children];
            const counts = [...countRow.children];
            const shift = counts.length - heads.length; // align from the right if the label columns differ

            heads.forEach((cell, i) => {
                const type = unitTypeFromElement(cell);
                const countCell = counts[i + shift];
                if (type && countCell) {
                    tabFound = true;
                    addUnit(units, type, toInt(countCell.textContent));
                }
            });
        });

        if (!tabFound) {
            // Fall back to the fixed column order used by js/page/tpl/cityMilitary.js
            const tds = tab.querySelectorAll('.militaryList .count td');
            _.each(fallbackOrder, (type, idx) => {
                if (tds[idx]) {
                    tabFound = true;
                    addUnit(units, type, toInt(tds[idx].textContent));
                }
            });
        }

        found = found || tabFound;
    });

    if (!found) {
        throw new Error(t('mil.err_unit_table'));
    }

    return units;
}

/**
 * Reads your own units from view=relatedCities (an occupied / allied city). The page has up to three boxes:
 * your units, other allies' units and the owner's garrison. Only your box has an action column (withdraw,
 * change home city), so only that table is counted. Units are marked "armybutton slinger" / "fleetbutton ship_ram".
 * Also returns the event ids of the withdraw links, so the same troops are not counted again as a movement.
 */
export function readRelatedCityUnits(doc) {
    const units = emptyUnits();
    const eventIds = [];
    const tables = [...doc.querySelectorAll('table.table01')];
    const own = tables.filter(table => table.querySelector('th.rowAction'));
    if (!own.length) {
        throw new Error(t('mil.err_unit_table'));
    }

    own.forEach((table) => {
        table.querySelectorAll('td.rowTroop .troops [class]').forEach((el) => {
            addUnit(units, unitTypeFromClass(el.getAttribute('class')), toInt(el.textContent));
        });
        table.querySelectorAll('a[href*="abortFleetOperation"]').forEach((a) => {
            const id = toInt((a.getAttribute('href').match(/[?&]eventId=(\d+)/) || [])[1]);
            id && eventIds.push(id);
        });
    });

    return { units, eventIds };
}

function parseGarrison(view, html, strict = false) {
    if (view === 'relatedCities') {
        return readRelatedCityUnits(parseHtml(html));
    }

    return { units: parseCityMilitary(html, strict), eventIds: [] };
}

function storeActionPoints(cityId, resp) {
    const header = resp.commands.updateGlobalData && resp.commands.updateGlobalData.headerData;
    if (!header || typeof header.maxActionPoints === 'undefined') {
        return;
    }

    const city = Front.ikaeasyData.getCity(cityId);
    city._data.maxActionPoints = toInt(header.maxActionPoints);
    city.save();
}

function storeGarrison(location, units, entry = {}, eventIds = []) {
    // Keep the existing per-city military store in sync for own cities.
    if (location.relationship === Relationship.OWN) {
        const mil = Front.ikaeasyData.getCity(location.id).military;
        mil.units = _.assign({}, units.land, units.navy);
        Front.ikaeasyData.save();
    }

    cache.garrison[location.id] = _.assign(entry, { status: 'ok', at: _.now(), units, eventIds, error: null });
    EmpireCache.commit('military', ['garrison', location.id], entry);
}

/** The game shows your troops in your own cities with cityMilitary and in occupied / allied cities with relatedCities. */
export function garrisonView(relationship) {
    return relationship === Relationship.OWN ? 'cityMilitary' : 'relatedCities';
}

export async function loadGarrison(location, force = false, pace = REQUEST_GAP) {
    const prev = cache.garrison[location.id];
    if (!force && (fresh(prev) || (prev && prev.status === 'loading'))) {
        return prev;
    }

    const entry = cache.garrison[location.id] = {
        status: 'loading',
        at: prev ? prev.at : 0,
        units: prev ? prev.units : null,
        error: null
    };

    let resp = null;
    try {
        const view = garrisonView(location.relationship);
        const params = {
            view,
            activeTab: 'tabUnits',
            cityId: location.id,
            currentCityId: location.id
        };
        if (view === 'relatedCities') {
            // same parameters the game sends when it opens your troops in an occupied / allied city
            _.assign(params, { backgroundView: 'city', templateView: view });
        }

        resp = await request(params, pace);
        const { units, eventIds } = parseGarrison(view, changeViewHtml(resp, view)[1]);
        log(`city ${location.id}: parsed ${sumUnits(units)} units`);

        if (location.relationship === Relationship.OWN) {
            storeActionPoints(location.id, resp);
        }

        storeGarrison(location, units, entry, eventIds);
    } catch (e) {
        log(`city ${location.id}: parser/request failure`, e.message);
        if (resp) {
            // what the game actually answered (token removed), to diagnose views that changed
            const cv = resp.commands.changeView;
            log(`city ${location.id} (${location.relationship}) response:`, {
                commands: Object.keys(resp.commands),
                view: Array.isArray(cv) ? cv[0] : null,
                raw: resp.raw.replace(/("actionRequest"\s*:\s*")[^"]*/g, '$1***').slice(0, 6000)
            });
        }
        _.assign(entry, { status: 'error', error: e.message });
    }

    return entry;
}

/** Event ids of armies / fleets known to be stationed in a city (they must not count as in transit too). */
export function stationedEventIds() {
    const ids = new Set();
    _.each(cache.garrison, g => _.each(g && g.eventIds, id => ids.add(id)));
    return ids;
}

export function getGarrison(cityId) {
    return cache.garrison[cityId] || null;
}

/* ------------------------------------------------------------------ */
/* Movements                                                           */
/* ------------------------------------------------------------------ */

function extractMovementUnits(mov) {
    const units = emptyUnits();
    let transports = 0;

    const visit = (arr) => {
        _.each(arr, (u) => {
            if (!u || typeof u !== 'object') {
                return;
            }

            const type = unitTypeFromClass(u.cssClass || u.class || u.type || '');
            const cnt = toInt(u.amount !== undefined ? u.amount : u.count);
            if (type === 'ship_transport') {
                transports += cnt;
            } else {
                addUnit(units, type, cnt);
            }
        });
    };

    [mov.army, mov.fleet].forEach((group) => {
        if (group && typeof group === 'object') {
            _.each(group, (v) => {
                if (Array.isArray(v)) {
                    visit(v);
                }
            });
        }
    });

    if (Array.isArray(mov.units)) {
        visit(mov.units);
    }

    return { units, transports };
}

function normalizeMovement(mov, serverNow, fetchedAt) {
    const ev = mov.event || {};
    const missionKey = String(ev.missionIconClass || '').trim();
    const missionInfo = MISSIONS[missionKey] || null;
    const { units, transports } = extractMovementUnits(mov);

    const armyAmount = toInt(mov.army && mov.army.amount);
    const fleetAmount = toInt(mov.fleet && mov.fleet.amount);
    const landCount = _.sum(_.values(units.land));
    const navyCount = _.sum(_.values(units.navy));

    let branch = missionInfo ? missionInfo.branch : null;
    if (landCount && !navyCount) {
        branch = 'land';
    } else if (navyCount && !landCount) {
        branch = 'navy';
    } else if (landCount && navyCount) {
        branch = 'mixed';
    } else if (!branch) {
        branch = armyAmount ? 'land' : 'navy';
    }

    const returning = !!(ev.isFleetReturning || toInt(ev.isReturning));
    const state = toInt(ev.missionState);
    const origin = mov.origin || {};
    const target = mov.target || {};

    const departure = toInt(ev.startTime || mov.startTime || mov.departureTime);

    return {
        id: ev.id,
        missionKey,
        missionLabel: missionLabel(missionKey, ev.missionText),
        missionText: ev.missionText || '',
        state,
        returning,
        engaged: !returning && state > 2,
        hostile: !!mov.isHostile,
        own: !!mov.isOwnArmyOrFleet,
        sameAlliance: !!mov.isSameAlliance,
        civilian: CIVILIAN_MISSIONS.indexOf(missionKey) > -1,
        branch,
        origin: {
            cityId: toInt(origin.cityId),
            name: origin.name || '?',
            avatarName: origin.avatarName || '',
            islandId: toInt(origin.islandId),
            relationship: relationshipOf(origin.cityId)
        },
        target: {
            cityId: toInt(target.cityId),
            name: target.name || '?',
            avatarName: target.avatarName || '',
            islandId: toInt(target.islandId),
            relationship: relationshipOf(target.cityId)
        },
        arrival: serverToLocal(toInt(mov.eventTime), serverNow, fetchedAt),
        departure: departure ? serverToLocal(departure, serverNow, fetchedAt) : null,
        armyAmount,
        fleetAmount,
        transports,
        units,
        unitCount: (landCount + navyCount) || (armyAmount + Math.max(fleetAmount - transports, 0))
    };
}

function isMilitaryMovement(m) {
    if (m.hostile) {
        return true;
    }

    if (m.civilian) {
        return sumUnits(m.units) > 0 || m.armyAmount > 0;
    }

    return true;
}

function storeMovements(raw, serverNow, fetchedAt, entry = {}) {
    const list = raw.map(m => normalizeMovement(m, serverNow, fetchedAt)).filter(isMilitaryMovement);
    log(`movements: ${raw.length} total, ${list.length} military`);

    cache.movements = _.assign(entry, { status: 'ok', at: _.now(), list, error: null });
    EmpireCache.commit('military', ['movements'], entry);
}

export async function loadMovements(force = false, pace = REQUEST_GAP) {
    const prev = cache.movements;
    if (!force && (fresh(prev) || (prev && prev.status === 'loading'))) {
        return prev;
    }

    const entry = cache.movements = {
        status: 'loading',
        at: prev ? prev.at : 0,
        list: prev ? prev.list : null,
        error: null
    };

    try {
        let raw, serverNow = null, fetchedAt = _.now();

        // Reuse what the game already delivered when the military advisor is open.
        if (!force && Front.tpl === 'militaryAdvisor' && Front.viewData && Array.isArray(Front.viewData.militaryAndFleetMovements)) {
            raw = Front.viewData.militaryAndFleetMovements;
            log('movements reused from open military advisor');
        } else {
            const resp = await request({
                view: 'militaryAdvisor',
                currentCityId: Front.data.cities.selectedCityId
            }, pace);

            const cv = changeViewHtml(resp, 'militaryAdvisor');
            const params = cv[2] && cv[2].viewScriptParams;
            if (!params || !Array.isArray(params.militaryAndFleetMovements)) {
                throw new Error(t('mil.err_no_movement_list'));
            }

            raw = params.militaryAndFleetMovements;
            serverNow = resp.serverTime;
            fetchedAt = resp.fetchedAt;
        }

        storeMovements(raw, serverNow, fetchedAt, entry);
    } catch (e) {
        log('movements failure', e.message);
        _.assign(entry, { status: 'error', error: e.message });
    }

    return entry;
}

export function getMovements() {
    return cache.movements;
}

/* ------------------------------------------------------------------ */
/* Production                                                          */
/* ------------------------------------------------------------------ */

function parseBatch(container) {
    const units = emptyUnits();
    [...container.children].filter(el => el.classList.contains('army_wrapper')).forEach((w) => {
        const type = unitTypeFromElement(w);
        const label = w.querySelector('.unitcounttextlabel');
        addUnit(units, type, toInt(label ? label.textContent : ''));
    });

    return units;
}

function findCountdown(raw, anchor) {
    const re = /enddate\\?["']?\s*:\s*\\?["']?(\d{9,11})/g;
    const found = [];
    let m;
    while ((m = re.exec(raw))) {
        found.push({ index: m.index, end: parseInt(m[1]) });
    }

    if (!found.length) {
        return null;
    }

    let best = found[0];
    const anchorIdx = raw.indexOf(anchor);
    if (anchorIdx > -1) {
        best = _.minBy(found, f => Math.abs(f.index - anchorIdx));
    } else if (found.length > 1) {
        return null;
    }

    const cur = raw.slice(Math.max(0, best.index - 400), best.index + 400).match(/currentdate\\?["']?\s*:\s*\\?["']?(\d{9,11})/);
    return { end: best.end, current: cur ? parseInt(cur[1]) : null };
}

function parseProduction(resp, kind) {
    const html = changeViewHtml(resp, kind)[1];
    const doc = parseHtml(html);
    const list = doc.querySelector('#unitConstructionList');
    if (!list) {
        return [];
    }

    const items = [];
    const countdown = findCountdown(resp.raw, 'buildCountDown');
    const serverNow = (countdown && countdown.current) || resp.serverTime;

    items.push({
        current: true,
        units: parseBatch(list),
        endsAt: countdown ? serverToLocal(countdown.end, serverNow, resp.fetchedAt) : null,
        approx: false
    });

    [...list.children].filter(el => el.classList.contains('constructionBlock')).forEach((block) => {
        const span = block.querySelector(':scope > h4 span');
        let ms = 0;
        try {
            ms = span ? parseTimeString(span.textContent.trim()) : 0;
        } catch (e) {}

        items.push({
            current: false,
            units: parseBatch(block),
            endsAt: ms > 0 ? resp.fetchedAt + ms : null,
            approx: true
        });
    });

    return items.filter(i => sumUnits(i.units) > 0);
}

function cachedTraining(cityId, kind) {
    const mil = Front.ikaeasyData.getCity(cityId).military;
    const type = kind === 'barracks' ? 'units' : 'ships';
    return _.filter(mil.training, t => t.type === type && t.time > _.now()).map((t, i) => {
        const units = emptyUnits();
        _.each(t.units, (cnt, unit) => addUnit(units, unit, toInt(cnt)));
        return { current: i === 0, units, endsAt: t.time, approx: true };
    });
}

function productionTargets(city) {
    const targets = [];
    _.each([Buildings.BARRACKS, Buildings.SHIPYARD], (kind) => {
        _.each((city._data.buildings && city._data.buildings[kind]) || [], b => targets.push({ kind, position: b.position }));
    });

    return targets;
}

function sameQueue(a, b) {
    return a.kind === b.kind && String(a.position) === String(b.position);
}

// One barracks/shipyard window seen in the game: replace that queue, keep the city's other queues.
function captureProduction(cityId, kind, position, resp) {
    if (!cityId || relationshipOf(cityId) !== Relationship.OWN) {
        return false;
    }

    const prev = cache.production[cityId];
    if (prev && prev.status === 'loading') {
        return false; // a full load is running and will bring the same data
    }

    const targets = productionTargets(Front.ikaeasyData.getCity(cityId));
    if (position === undefined || position === null || position === '') {
        const same = targets.filter(t => t.kind === kind);
        if (same.length !== 1) {
            return false;
        }
        position = same[0].position;
    }

    const now = _.now();
    const seen = { kind, position, items: parseProduction(resp, kind), cached: false, at: now };
    const known = targets.some(t => sameQueue(t, seen)) ? targets : targets.concat([seen]);
    const queues = known.map((t) => {
        if (sameQueue(t, seen)) {
            return seen;
        }

        const old = prev && (prev.queues || []).find(q => sameQueue(q, t) && !q.cached);
        return old ? _.assign({}, old, { at: old.at || prev.at || 0 }) : null;
    }).filter(Boolean);

    // `at` is the oldest queue; a city with an unknown queue stays "partial" so it is fetched in full later.
    const entry = cache.production[cityId] = {
        status: 'ok',
        at: _.min(queues.map(q => q.at)) || now,
        queues,
        hasBarracks: known.some(t => t.kind === Buildings.BARRACKS),
        hasShipyard: known.some(t => t.kind === Buildings.SHIPYARD),
        error: null,
        partial: queues.length < known.length || queues.some(q => !q.at)
    };

    log(`city ${cityId} ${kind}: captured ${seen.items.length} queued batches from the game`);
    EmpireCache.commit('military', ['production', cityId], entry);
    return true;
}

export async function loadProduction(cityId, force = false, pace = REQUEST_GAP) {
    const prev = cache.production[cityId];
    if (!force && (fresh(prev) || (prev && prev.status === 'loading'))) {
        return prev;
    }

    const entry = cache.production[cityId] = {
        status: 'loading',
        at: prev ? prev.at : 0,
        queues: prev ? prev.queues : [],
        error: null
    };

    try {
        const city = Front.ikaeasyData.getCity(cityId);
        if (!city.buildings) {
            throw new Error(t('mil.err_positions_unknown'));
        }

        const queues = [];
        const errors = [];
        const targets = productionTargets(city);

        // barracks and shipyards of this city at once (results keep the targets' order)
        await Promise.all(targets.map(async (t, i) => {
            try {
                const resp = await request({
                    view: t.kind,
                    cityId,
                    position: t.position,
                    currentCityId: cityId
                }, pace);

                const items = parseProduction(resp, t.kind);
                log(`city ${cityId} ${t.kind}: ${items.length} queued batches`);
                queues[i] = { kind: t.kind, position: t.position, items, cached: false, at: _.now() };
            } catch (e) {
                log(`city ${cityId} ${t.kind} failure`, e.message);
                const items = cachedTraining(cityId, t.kind);
                queues[i] = { kind: t.kind, position: t.position, items, cached: true, error: e.message };
                errors.push(`${t.kind}: ${e.message}`);
            }
        }));

        _.assign(entry, {
            status: errors.length && errors.length === targets.length ? 'error' : 'ok',
            at: _.now(),
            queues,
            hasBarracks: targets.some(t => t.kind === Buildings.BARRACKS),
            hasShipyard: targets.some(t => t.kind === Buildings.SHIPYARD),
            error: errors.length ? errors.join('; ') : null,
            partial: errors.length > 0
        });
        EmpireCache.commit('military', ['production', cityId], entry);
    } catch (e) {
        _.assign(entry, { status: 'error', error: e.message });
    }

    return entry;
}

export function getProduction(cityId) {
    return cache.production[cityId] || null;
}

/* ------------------------------------------------------------------ */
/* Combat list                                                         */
/* ------------------------------------------------------------------ */

function battleKind(text) {
    if (/\b(sea|naval|fleet|port|ship)/i.test(text)) {
        return 'sea';
    }

    if (/\b(land|army|city|town)/i.test(text)) {
        return 'land';
    }

    return 'unknown';
}

export async function loadCombats(force = false, pace = REQUEST_GAP) {
    const prev = cache.combats;
    if (!force && (fresh(prev) || (prev && prev.status === 'loading'))) {
        return prev;
    }

    const entry = cache.combats = { status: 'loading', at: prev ? prev.at : 0, list: prev ? prev.list : null, error: null };

    try {
        const resp = await request({
            view: 'militaryAdvisorCombatList',
            currentCityId: Front.data.cities.selectedCityId
        }, pace);

        storeCombats(parseCombatList(changeViewHtml(resp, 'militaryAdvisorCombatList')[1]), entry);
    } catch (e) {
        log('combat list failure', e.message);
        _.assign(entry, { status: 'error', error: e.message });
    }

    return entry;
}

function storeCombats(list, entry = {}) {
    log(`combat list: ${list.length} rows`);
    cache.combats = _.assign(entry, { status: 'ok', at: _.now(), list, error: null });
    EmpireCache.commit('military', ['combats'], entry);
}

function parseCombatList(html) {
    const doc = parseHtml(html);
    const list = [];
    doc.querySelectorAll('#combatList tbody tr').forEach((tr) => {
        const subject = tr.querySelector('.subject');
        const onclick = (subject && subject.getAttribute('onclick')) || tr.getAttribute('onclick') || '';
        const idMatch = onclick.match(/(?:detailedCombatId|combatId)=(\d+)/);
        if (!idMatch) {
            return;
        }

        const dateEl = tr.querySelector('.date');
        const subjectText = (subject ? subject.textContent : tr.textContent).replace(/\s+/g, ' ').trim();
        const classes = [tr.getAttribute('class') || '', ...[...tr.querySelectorAll('[class]')].map(e => e.getAttribute('class'))].join(' ');

        list.push({
            id: parseInt(idMatch[1]),
            param: onclick.indexOf('detailedCombatId') > -1 ? 'detailedCombatId' : 'combatId',
            date: dateEl ? dateEl.textContent.replace(/\s+/g, ' ').trim() : '',
            subject: subjectText,
            kind: battleKind(`${classes} ${subjectText}`),
            running: /\b(ongoing|running|active|fighting|inProgress)\b/i.test(classes),
            unread: /\bunread|new\b/i.test(classes)
        });
    });

    return list;
}

export function getCombats() {
    return cache.combats;
}

/* ------------------------------------------------------------------ */
/* Unit images                                                         */
/* ------------------------------------------------------------------ */

let skinBase = null;

// Base URL the game itself loads "skin/..." images from (the current origin, also on localhost).
function getSkinBase() {
    if (skinBase) {
        return skinBase;
    }

    const img = [...document.querySelectorAll('img[src]')].find(i => i.src.indexOf('/skin/') > -1);
    if (img) {
        skinBase = img.src.slice(0, img.src.indexOf('/skin/') + 1);
    }

    return skinBase || new URL('.', document.baseURI).href;
}

// Bundled sprite sheets from ikalogs.ru (images/units/land.png, fleet.gif), 36px cells; offsets from ikalogs' CSS.
// Spartans are not on the sheets and use the image fallback chain below.
export const UNIT_SPRITES = {
    slinger: ['land', 0], swordsman: ['land', 36], phalanx: ['land', 72], archer: ['land', 108],
    marksman: ['land', 144], medic: ['land', 180], cook: ['land', 216], steamgiant: ['land', 252],
    gyrocopter: ['land', 288], bombardier: ['land', 324], catapult: ['land', 360], mortar: ['land', 396],
    ram: ['land', 432], barbarian: ['land', 504], spearman: ['land', 540],
    ship_ram: ['fleet', 36], ship_ballista: ['fleet', 72], ship_flamethrower: ['fleet', 108],
    ship_catapult: ['fleet', 144], ship_steamboat: ['fleet', 180], ship_mortar: ['fleet', 216],
    ship_submarine: ['fleet', 252], ship_tender: ['fleet', 288], ship_ballooncarrier: ['fleet', 324],
    ship_paddlespeedship: ['fleet', 360], ship_rocketship: ['fleet', 396]
};

// Candidate image URLs for a unit, best first. The last one is a bundled IkaEasy icon, so there is always an image.
export function unitImageCandidates(type) {
    const navy = isNavyUnit(type);
    const paths = navy
        ? [`skin/characters/fleet/60x60/${type}_faceright.png`, `skin/characters/fleet/40x40/${type}_r_40x40.png`]
        : [`skin/characters/military/x60_y60/y60_${type}_faceright.png`, `skin/characters/military/x40_y40/y40_${type}_faceright.png`, `skin/characters/military/120x100/${type}_r_120x100.png`];

    const bases = _.uniq([getSkinBase(), new URL('.', document.baseURI).href]);
    const urls = [];
    bases.forEach(base => paths.forEach(p => urls.push(base + p)));
    urls.push(chrome.runtime.getURL(navy ? 'images/fleet.png' : 'images/army.png'));

    return _.uniq(urls);
}

/* ------------------------------------------------------------------ */
/* Action points                                                       */
/* ------------------------------------------------------------------ */

// Available AP comes from the game header (ikariam.model.maxActionPoints, stored per city by IkaEasy).
// Total AP is derived from the Town Hall level: 3 + 1 per 4 levels.
export function getActionPoints(city) {
    const raw = city.get('maxActionPoints');
    const available = (raw === undefined || raw === null || raw === '') ? null : toInt(raw);

    const townHall = city.getBuildingByType(Buildings.TOWN_HALL);
    const total = townHall && townHall.level ? 3 + Math.floor(townHall.level / 4) : null;

    return { available, total };
}

/* ------------------------------------------------------------------ */
/* Passive capture                                                     */
/* ------------------------------------------------------------------ */

/**
 * Reuses a view the game itself just loaded (no extra request). `params` are that request's parameters,
 * with `cityId` already resolved by the caller. Returns true if the response was used.
 */
export function captureView(view, params, resp) {
    const cityId = toInt(params.cityId) || null;

    switch (view) {
        case 'cityMilitary':
        case 'relatedCities': {
            const rel = cityId && relationshipOf(cityId);
            if (!rel || rel === Relationship.OTHER || garrisonView(rel) !== view) {
                return false;
            }
            if (cache.garrison[cityId] && cache.garrison[cityId].status === 'loading') {
                return false;
            }

            const { units, eventIds } = parseGarrison(view, changeViewHtml(resp, view)[1], true);
            storeGarrison({ id: cityId, relationship: rel }, units, {}, eventIds);
            log(`city ${cityId}: captured ${sumUnits(units)} units from the game`);
            return true;
        }

        case Buildings.BARRACKS:
        case Buildings.SHIPYARD:
            return captureProduction(cityId, view, params.position, resp);

        case 'militaryAdvisor': {
            const cv = changeViewHtml(resp, view);
            const p = cv[2] && cv[2].viewScriptParams;
            if (!p || !Array.isArray(p.militaryAndFleetMovements) || (cache.movements && cache.movements.status === 'loading')) {
                return false;
            }

            storeMovements(p.militaryAndFleetMovements, resp.serverTime, resp.fetchedAt);
            return true;
        }

        case 'militaryAdvisorCombatList': {
            if (cache.combats && cache.combats.status === 'loading') {
                return false;
            }

            storeCombats(parseCombatList(changeViewHtml(resp, view)[1]));
            return true;
        }
    }

    return false;
}

// Shared with other read-only loaders (building costs) so all IkaEasy requests use one spaced-out queue.
export { request as gameRequest };
