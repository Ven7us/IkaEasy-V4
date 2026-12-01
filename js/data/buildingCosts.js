/**
 * Building upgrade costs, read from the game instead of a hardcoded table.
 *
 * Sources, best first:
 *  1. The upgrade box of a building window the player opened ("needed for level N"): exact, all reductions applied.
 *  2. The game's building help page (view=buildingDetail): a cost table for 50 levels from 3 below the current
 *     city's level, already including the player's cost research. Reduction buildings are applied on top:
 *        cost = floor(table / (1 - research) * (1 - research - building))
 *     Checked against 23 real upgrade boxes (worst case 1 unit off, the game rounds its table).
 *  3. The old IkaEasy table (costs before game update 13.0.2), marked as an old estimate.
 *
 * Everything is cached per world and player (setItem uses getThisKey). Requests are read-only GETs through
 * the shared, spaced-out queue of militaryOverview.js.
 */
import Db from '../helper/db.js';
import { getItem, setItem, getInt, parseTimeString } from '../utils.js';
import { Buildings } from '../const.js';
import { gameRequest } from './militaryOverview.js';

const TABLES_KEY = 'building_cost_tables';
const SEEN_KEY = 'building_upgrade_seen';
const TABLE_TTL = 3 * 24 * 3600 * 1000;
const REDUCTION_CAP = 50; // reduction buildings give 1% per level, at most 50% since 13.0

// research id -> % cost reduction
const COST_RESEARCH = { 2020: 2, 2060: 4, 2100: 8 };
// resource -> reduction building
const REDUCERS = {
    wood: Buildings.CARPENTER,
    wine: Buildings.WINE_PRESS,
    marble: Buildings.ARCHITECT,
    glass: Buildings.OPTICIAN,
    sulfur: Buildings.FIREWORK_TEST_AREA
};
const RESOURCES = ['wood', 'wine', 'marble', 'glass', 'sulfur'];
const RESOURCE_CLASS = { wood: 'wood', wine: 'wine', marble: 'marble', crystal: 'glass', glass: 'glass', sulfur: 'sulfur' };

const OLD_DB = Db.db().source;

let tables = null;
let seen = null;
let loading = null;
// building@city already requested this session: rows come from the selected city's view, so a city with
// much lower levels only gets its rows once the player switches to it (no request loops)
const attempted = new Set();

function debug(...args) {
    try {
        if (localStorage.getItem('ikaeasy_costs_debug') === '1') {
            console.log('[IkaEasy Costs]', ...args);
        }
    } catch (e) {}
}

function loadState() {
    if (!tables) {
        tables = getItem(TABLES_KEY) || { ids: {}, names: {}, buildings: {}, idsAt: 0 };
    }
    if (!seen) {
        seen = getItem(SEEN_KEY) || { upgrades: {}, forge: {} };
    }
}

function saveTables() {
    setItem(TABLES_KEY, tables);
}

function saveSeen() {
    setItem(SEEN_KEY, seen);
}

function parseHtml(html) {
    // DOMParser does not run scripts or load images
    return new DOMParser().parseFromString(`<div id="ie-cost-root">${html}</div>`, 'text/html');
}

function parseTime(text) {
    try {
        // parseTimeString returns milliseconds; costs keep seconds
        return Math.round((parseTimeString(String(text || '').trim()) || 0) / 1000);
    } catch (e) {
        return 0;
    }
}

function parsePercent(text) {
    const m = String(text || '').match(/-?\d+(?:[.,]\d+)?/);
    return m ? parseFloat(m[0].replace(',', '.')) : null;
}

/* ---------- player research ---------- */

export function researchPercent() {
    const r = Front.ikaeasyData && Front.ikaeasyData.research;
    if (!r || !r._data) {
        return null;
    }

    return _.sum(_.map(COST_RESEARCH, (pct, id) => (r.has(parseInt(id)) ? pct : 0)));
}

/** % reduction per resource from the reduction buildings in this city (capped). */
export function buildingReductions(city) {
    const out = {};
    _.each(REDUCERS, (building, res) => {
        const b = city && city.getBuildingByType ? city.getBuildingByType(building) : null;
        out[res] = Math.min(REDUCTION_CAP, b ? (parseInt(b.level) || 0) : 0);
    });
    return out;
}

/* ---------- help-page cost tables ---------- */

function parseHelpList(html) {
    const ids = {};
    const re = /button_building\s+([a-zA-Z]+)"[\s\S]*?buildingId=(\d+)/g;
    let m;
    while ((m = re.exec(html))) {
        ids[m[1]] = parseInt(m[2]);
    }
    return ids;
}

function parseCostTable(html) {
    const doc = parseHtml(html);
    const out = { key: null, name: null, rows: {} };

    const img = doc.querySelector('div.buildingimg');
    if (img) {
        out.name = img.getAttribute('alt');
        const td = img.closest('td');
        if (td && td.className) {
            out.key = td.className.trim().split(/\s+/)[0];
        }
    }

    const table = doc.querySelector('table.table01');
    if (!table) {
        return out;
    }

    // Column types come from the header icons, matched against the game's own resource icons in the page header.
    const icons = resourceIcons();
    const headers = [...table.querySelectorAll('tr:first-child th.costs')];
    const cols = headers.map((th, i) => {
        const src = (th.querySelector('img') || {}).getAttribute ? th.querySelector('img').getAttribute('src') : '';
        return icons[iconId(src)] || (i === headers.length - 1 ? 'time' : null);
    });

    for (const tr of table.querySelectorAll('tr')) {
        const lvlTd = tr.querySelector('td.level');
        if (!lvlTd) {
            continue;
        }
        const level = getInt(lvlTd.textContent);
        const cells = [...tr.querySelectorAll('td.costs')];
        const row = {};
        cells.forEach((td, i) => {
            const type = cols[i];
            if (!type) {
                return;
            }
            if (type === 'time') {
                row.time = parseTime(td.textContent);
            } else {
                const tip = td.querySelector('.tooltip');
                row[type] = getInt((tip || td).textContent);
            }
        });
        out.rows[level] = row;
    }

    return out;
}

function iconId(src) {
    return String(src || '').split('/').pop().split('.')[0];
}

// Resource icon file -> resource. Learned from the Palace table, the only one listing all five resources
// (always in the game's order: wood, wine, marble, crystal, sulfur, then build time).
function resourceIcons() {
    loadState();
    return tables.icons || {};
}

// Learns icon ids from a table with all five resources (Palace): columns are always in the game's resource order.
function learnIcons(html) {
    const doc = parseHtml(html);
    const ths = [...doc.querySelectorAll('table.table01 tr:first-child th.costs img')];
    if (ths.length === 6) {
        tables.icons = {};
        ['wood', 'wine', 'marble', 'glass', 'sulfur', 'time'].forEach((r, i) => {
            tables.icons[iconId(ths[i].getAttribute('src'))] = r;
        });
    }
}

function cv(resp) {
    const c = resp.commands.changeView;
    return (Array.isArray(c) && typeof c[1] === 'string') ? c[1] : null;
}

async function loadIds() {
    const resp = await gameRequest({ view: 'buildingDetail', buildingId: 0, helpId: 1, templateView: 'ikipedia', currentCityId: Front.data.cities.selectedCityId });
    const html = cv(resp);
    const ids = html ? parseHelpList(html) : {};
    if (_.size(ids)) {
        tables.ids = ids;
        tables.idsAt = _.now();
        saveTables();
    }
    debug('building ids', ids);
}

async function loadTable(key) {
    const id = tables.ids[key];
    if (typeof id !== 'number') {
        return;
    }

    const resp = await gameRequest({ view: 'buildingDetail', buildingId: id, helpId: 1, templateView: 'buildingDetail', currentCityId: Front.data.cities.selectedCityId });
    const html = cv(resp);
    if (!html) {
        return;
    }

    if (key === Buildings.PALACE || key === Buildings.GOVERNORS_RESIDENCE) {
        learnIcons(html);
    }

    const t = parseCostTable(html);
    if (!_.size(t.rows)) {
        return;
    }

    const prev = tables.buildings[key] || { rows: {} };
    const levels = _.keys(t.rows).map(Number).sort((a, b) => a - b);
    const entry = {
        name: t.name || prev.name,
        rows: _.assign({}, prev.rows, t.rows),
        research: researchPercent(),
        at: _.now(),
        // the page lists 50 levels; a shorter list ends at the maximum level
        maxLevel: (levels.length < 50) ? levels[levels.length - 1] : (prev.maxLevel || null)
    };
    tables.buildings[key] = entry;
    if (t.name) {
        tables.names[key] = t.name;
    }
    saveTables();
    debug('table', key, levels[0], '-', levels[levels.length - 1]);
}

/**
 * Makes sure cost rows exist for the given needs: [{ building, level }]. Read-only GETs, spaced out.
 * Rows come from the currently selected city's point of view (3 levels below its level and up).
 */
export function ensureTables(needs) {
    loadState();
    if (loading) {
        return loading;
    }

    const now = _.now();
    const selected = Front.data.cities.selectedCityId;
    const missing = _.uniq(needs.filter((n) => {
        const t = tables.buildings[n.building];
        return !t || !t.rows[n.level] || (now - t.at > TABLE_TTL);
    }).map(n => n.building)).filter(key => !attempted.has(`${key}@${selected}`));
    missing.forEach(key => attempted.add(`${key}@${selected}`));

    if (!missing.length) {
        return Promise.resolve(false);
    }

    loading = (async () => {
        try {
            if (!_.size(tables.ids) || now - tables.idsAt > TABLE_TTL) {
                await loadIds();
            }
            if (!_.size(tables.icons)) {
                await loadTable(Buildings.PALACE);
                _.pull(missing, Buildings.PALACE);
            }
            // its localized name identifies the Forge line in every building's build-time tooltip
            if (!tables.names[Buildings.CHRONOS_FORGE] && missing.indexOf(Buildings.CHRONOS_FORGE) === -1) {
                missing.push(Buildings.CHRONOS_FORGE);
            }
            for (const key of missing) {
                try {
                    await loadTable(key);
                } catch (e) {
                    debug('table failed', key, e);
                }
            }
            return true;
        } catch (e) {
            debug('ensureTables failed', e);
            return false;
        } finally {
            loading = null;
        }
    })();

    return loading;
}

/* ---------- upgrade boxes the player opens ---------- */

/** Called for every view the game shows; only building windows with an upgrade box are used. */
export function captureView(viewName, html) {
    if (typeof html !== 'string' || html.indexOf('buildingUpgrade') === -1) {
        return;
    }

    try {
        loadState();
        const doc = parseHtml(html);
        const box = doc.getElementById('buildingUpgrade');
        if (!box) {
            return;
        }

        // the upgrade link has city, position and level; when upgrading isn't possible right now it is "#",
        // so fall back to the level box and any other link of this window
        const btn = box.querySelector('a[href*="position="][href*="level="]');
        const href = btn ? btn.getAttribute('href') : '';
        const any = html.match(/cityId=(\d+)[^"']*?position=(\d+)/) || [];
        const cityId = getInt((href.match(/cityId=(\d+)/) || [])[1] || any[1]);
        const position = (href.match(/position=(\d+)/) || [])[1] || any[2];
        const showLevel = box.querySelector('li.showLevel');
        const level = getInt((href.match(/level=(\d+)/) || [])[1]) || (showLevel ? getInt(showLevel.textContent) : 0);

        // forge bonus is listed in the build time tooltip of every building in that city
        const forgeName = tables.names[Buildings.CHRONOS_FORGE];
        if (cityId && forgeName) {
            for (const tr of box.querySelectorAll('#buildingTimeToolTipSidebarContents tr')) {
                const tds = tr.querySelectorAll('td');
                if (tds.length === 2 && tds[0].textContent.trim() === forgeName) {
                    const pct = parsePercent(tds[1].textContent);
                    if (pct !== null) {
                        seen.forge[cityId] = { pct: Math.abs(pct), at: _.now() };
                    }
                }
            }
        }

        if (!cityId || typeof position === 'undefined' || !level) {
            saveSeen();
            return;
        }

        const resources = {};
        for (const li of box.querySelectorAll('ul.resources li')) {
            const cls = (li.className || '').trim().split(/\s+/)[0];
            const res = RESOURCE_CLASS[cls];
            if (res) {
                const title = li.getAttribute('title') || li.textContent;
                resources[res] = getInt(title.split(':').pop());
            }
        }

        const timeDiv = box.querySelector('#buildingTimeToolTipSidebarContents > div');
        const timeText = timeDiv ? timeDiv.textContent.split(':').slice(1).join(':') : '';

        seen.upgrades[`${cityId}:${position}`] = {
            building: viewName,
            level: level + 1,
            resources: resources,
            time: parseTime(timeText),
            research: researchPercent(),
            at: _.now()
        };
        saveSeen();
        debug('captured', viewName, cityId, position, level + 1, resources);
    } catch (e) {
        debug('capture failed', e);
    }
}

export function getForgePercent(cityId) {
    loadState();
    const f = seen.forge[cityId];
    return f ? f.pct : null;
}

/* ---------- the engine ---------- */

/**
 * Cost to bring a building in `city` to `level`.
 * Returns { resources: {wood, ...}, time (s) | null, source: 'game' | 'table' | 'old', maxLevel } or null when unknown.
 */
export function getUpgradeCost(city, building, level, position) {
    loadState();
    const cityId = city ? (city.cityId || city.id) : null;
    const research = researchPercent();
    const reductions = buildingReductions(city);
    const t = tables.buildings[building];
    const maxLevel = t ? t.maxLevel : null;
    const forge = (building === Buildings.CHRONOS_FORGE) ? 0 : getForgePercent(cityId);

    // 1. the game's own upgrade box, if nothing that changes the cost happened since
    const s = (cityId && typeof position !== 'undefined') ? seen.upgrades[`${cityId}:${position}`] : null;
    if (s && s.building === building && s.level === level && s.research === research && _.size(s.resources)) {
        return { resources: _.clone(s.resources), time: s.time || null, source: 'game', maxLevel };
    }

    // 2. help table + reductions
    const row = t && t.rows[level];
    if (row) {
        const rFetch = (typeof t.research === 'number') ? t.research : (research || 0);
        const rNow = (typeof research === 'number') ? research : rFetch;
        const resources = {};
        RESOURCES.forEach((res) => {
            const base = row[res];
            if (!base) {
                return;
            }
            const factor = (1 - rNow / 100 - reductions[res] / 100) / (1 - rFetch / 100);
            resources[res] = Math.floor(base * factor);
        });

        let time = row.time || null;
        if (time && forge) {
            time = Math.round(time * (1 - forge / 100));
        }
        return { resources, time, source: 'table', maxLevel, forge };
    }

    // 3. old IkaEasy table (pre 13.0.2)
    // (old table index i = cost of going from level i to i + 1)
    const old = OLD_DB[building] && OLD_DB[building][level - 1];
    if (old) {
        const discount = city && city.getBuildingsCostDiscount ? city.getBuildingsCostDiscount() : {};
        const resources = {};
        _.each(old, (v, k) => {
            if (v) {
                resources[k] = Math.floor(v * (discount[k] || 1));
            }
        });
        return { resources, time: null, source: 'old', maxLevel };
    }

    return null;
}

/** True when the game says the building can't go higher, or the table ends below `level`. */
export function isMaxLevel(buildingInfo, building, level) {
    if (buildingInfo && buildingInfo.isMaxLevel) {
        return true;
    }
    loadState();
    const t = tables.buildings[building];
    return !!(t && t.maxLevel && level > t.maxLevel);
}
