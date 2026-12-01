/**
 * Passive capture: when the game itself loads a military view during normal play (troops in a city,
 * barracks, shipyard, military advisor, combat list, Spy hideout), the same response updates the Empire
 * Manager cache. Nothing is requested here. City resources/buildings are already taken from every game
 * response by navigation.handle_updateGlobalData.
 *
 * Responses come from inner/ikaeasy.js (jQuery ajaxSuccess in the page), so they always belong to this tab's
 * session and world. IkaEasy's own requests (source 'ikaeasy') are skipped; their loaders store them directly.
 */
import { findServerTime, captureView } from './militaryOverview.js';
import { captureSafehouse } from './espionage.js';

const VIEWS = ['cityMilitary', 'relatedCities', 'barracks', 'shipyard', 'militaryAdvisor', 'militaryAdvisorCombatList', 'safehouse'];

function queryParams(str) {
    const out = {};
    try {
        new URLSearchParams(str || '').forEach((v, k) => {
            out[k] = v;
        });
    } catch (e) {}

    return out;
}

function requestParams(request) {
    let query = '';
    try {
        query = new URL(request.url || '', location.href).search;
    } catch (e) {}

    // A POST (e.g. recruiting) carries cityId / position in the form body.
    return _.assign(queryParams(request.body), queryParams(query));
}

function capture(request) {
    if (!request || request.source === 'ikaeasy' || typeof request.data !== 'string' || !Front.ikaeasyData) {
        return;
    }

    // Cheap check before parsing a large response.
    const view = (request.data.match(/"changeView"\s*,\s*\[\s*"(\w+)"/) || [])[1];
    if (VIEWS.indexOf(view) === -1) {
        return;
    }

    let json;
    try {
        json = JSON.parse(request.data);
    } catch (e) {
        return;
    }
    if (!Array.isArray(json)) {
        return;
    }

    const commands = {};
    json.forEach((c) => {
        if (Array.isArray(c) && c.length === 2 && typeof c[0] === 'string' && !(c[0] in commands)) {
            commands[c[0]] = c[1];
        }
    });

    const cv = commands.changeView;
    if (!Array.isArray(cv) || VIEWS.indexOf(cv[0]) === -1 || typeof cv[1] !== 'string') {
        return;
    }

    const params = requestParams(request);
    const bg = commands.updateGlobalData && commands.updateGlobalData.backgroundData;
    // Without an explicit city, a city background view tells which city the window belongs to.
    params.cityId = parseInt(params.cityId) || parseInt(params.currentCityId) || (bg && bg.position && parseInt(bg.id)) || null;

    const resp = { raw: request.data, commands, fetchedAt: _.now(), serverTime: findServerTime(commands) };
    if (cv[0] === 'safehouse') {
        params.cityId && captureSafehouse(params.cityId, cv[1]);
    } else {
        captureView(cv[0], params, resp);
    }
}

export function initPassiveCapture(front) {
    front.on('ajax', (request) => {
        try {
            capture(request);
        } catch (e) {
            // never disturb the game or the other 'ajax' listeners
            console.debug('[IkaEasy] passive capture skipped:', e && e.message);
        }
    });
}
