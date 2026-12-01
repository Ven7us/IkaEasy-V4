/**
 * Espionage overview: reads each own city's Spy hideout window (view=safehouse, read-only GET through the
 * shared request queue) and keeps the result in memory for a few minutes.
 * Labels come from the game page; only numbers and links are parsed, so it works in every language.
 */
import { getInt } from '../utils.js';
import { Buildings } from '../const.js';
import { gameRequest } from './militaryOverview.js';

const TTL = 5 * 60 * 1000;
const cache = {};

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

export async function loadHideout(city, force = false) {
    const c = cache[city.id];
    if (!force && c && (c.status === 'ok') && (_.now() - c.at < TTL)) {
        return c;
    }
    if (city.position === null || city.position === undefined) {
        return null;
    }

    cache[city.id] = _.assign({}, c, { status: 'loading' });
    try {
        const resp = await gameRequest({ view: 'safehouse', activeTab: 'tabSafehouse', cityId: city.id, position: city.position, currentCityId: city.id });
        const cv = resp.commands.changeView;
        if (!Array.isArray(cv) || typeof cv[1] !== 'string') {
            throw new Error('No Spy hideout content in response');
        }
        cache[city.id] = _.assign(parseSafehouse(cv[1]), { status: 'ok', at: _.now() });
    } catch (e) {
        cache[city.id] = _.assign({}, c, { status: 'error', error: e.message, at: _.now() });
    }
    return cache[city.id];
}
