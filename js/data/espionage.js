/**
 * Espionage overview: reads each own city's Spy hideout window (view=safehouse, read-only GET through the
 * shared request queue). Results are persisted per world by data/empireCache.js and also taken from the
 * game's own Spy hideout window when the player opens it.
 * Labels come from the game page; only numbers and links are parsed, so it works in every language.
 */
import { getInt } from '../utils.js';
import { Buildings } from '../const.js';
import { gameRequest } from './militaryOverview.js';
import * as EmpireCache from './empireCache.js';

const cache = EmpireCache.bucket('spies', {});

function parseHtml(html) {
    return new DOMParser().parseFromString(`<div id="ie-spy-root">${html}</div>`, 'text/html');
}

function text(el) {
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
}

function parseSafehouse(html) {
    const doc = parseHtml(html);
    const out = { level: null, max: null, training: null, defending: null, onMission: null, missions: [] };

    const lvl = doc.querySelector('#buildingUpgrade li.showLevel');
    if (lvl) {
        out.level = getInt(lvl.textContent);
    }

    const stats = doc.querySelector('.spy_stats_content');
    if (stats) {
        out.max = getInt(text(stats.querySelector('b')));
        // always in this order: waiting for training, defending, on a mission
        const li = [...stats.querySelectorAll('ul li')].map(e => getInt(e.textContent));
        out.training = li[0] !== undefined ? li[0] : null;
        out.defending = li[1] !== undefined ? li[1] : null;
        out.onMission = li[2] !== undefined ? li[2] : null;
    }

    for (const info of doc.querySelectorAll('.spyinfo')) {
        const user = info.querySelector('li.user a[href*="avatarId="]');
        const ally = info.querySelector('li.user a[href*="allyId="]');
        const city = info.querySelector('li.city a[href*="cityId="]');
        const plain = [...info.querySelectorAll('ul > li')].find(li => !li.className);
        const status = info.querySelector('li.status');
        const coords = (text(city).match(/\((\d+):(\d+)\)/) || []);

        out.missions.push({
            player: text(user),
            avatarId: user ? getInt((user.getAttribute('href').match(/avatarId=(\d+)/) || [])[1]) : null,
            ally: text(ally),
            cityName: city ? (city.getAttribute('title') || text(city)) : '',
            cityId: city ? getInt((city.getAttribute('href').match(/cityId=(\d+)/) || [])[1]) : null,
            coords: coords[1] ? `${coords[1]}:${coords[2]}` : '',
            spies: plain ? getInt(plain.textContent) : null,
            status: text(status)
        });
    }

    return out;
}

/** Own cities with a known Spy hideout: [{ id, name, coords, position }] */
export function hideoutCities() {
    const list = [];
    _.each(Front.ikaeasyData.ownCities, (city) => {
        const c = Front.data.cities[`city_${city.cityId}`] || {};
        const b = city.getBuildingByType(Buildings.HIDEOUT);
        list.push({
            id: city.cityId,
            name: c.name || `#${city.cityId}`,
            coords: c.coords || '',
            position: b ? b.position : null,
            known: !!city.buildings
        });
    });
    return list;
}

export function getHideout(cityId) {
    return cache[cityId] || null;
}

function storeHideout(cityId, parsed) {
    cache[cityId] = _.assign(parsed, { status: 'ok', at: _.now() });
    EmpireCache.commit('spies', [cityId], cache[cityId]);
}

/** The game's own Spy hideout window (passive capture). Other tabs of that window carry no stats and are ignored. */
export function captureSafehouse(cityId, html) {
    const own = Front.ikaeasyData.ownCities.some(c => c.cityId === cityId);
    if (!own || (cache[cityId] && cache[cityId].status === 'loading')) {
        return false;
    }

    const parsed = parseSafehouse(html);
    if (parsed.max === null) {
        return false;
    }

    storeHideout(cityId, parsed);
    return true;
}

export async function loadHideout(city, force = false, pace) {
    const c = cache[city.id];
    if (!force && c && (c.status === 'ok') && !EmpireCache.isStale(c.at)) {
        return c;
    }
    if (city.position === null || city.position === undefined) {
        return null;
    }

    cache[city.id] = _.assign({}, c, { status: 'loading' });
    try {
        const resp = await gameRequest({ view: 'safehouse', activeTab: 'tabSafehouse', cityId: city.id, position: city.position, currentCityId: city.id }, pace);
        const cv = resp.commands.changeView;
        if (!Array.isArray(cv) || typeof cv[1] !== 'string') {
            throw new Error(LANGUAGE.getLocalizedString('spy.err_no_content'));
        }
        storeHideout(city.id, parseSafehouse(cv[1]));
    } catch (e) {
        // keep the time of the last good read, so old numbers are not shown as fresh
        cache[city.id] = _.assign({}, c, { status: 'error', error: e.message, at: (c && c.at) || 0 });
    }
    return cache[city.id];
}
