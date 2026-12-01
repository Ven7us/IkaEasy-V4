/**
 * Ship capacities and free ships, read from the game instead of hardcoded.
 *
 * The transport screen (and buy/sell/colonize screens) define a global
 * `transportConfig` in the page with the real per-ship capacity, which already
 * includes upgrades. Content scripts can't read page globals, so a tiny
 * read-only snippet posts the values back. The last good values are cached
 * per world/player (getThisKey) as a fallback.
 */
import { execute_js, getItem, setItem, getInt } from '../utils.js';

const MSG_TYPE = 'IKAEASY_SHIP_CONFIG';
const CACHE_KEY = 'ship_capacity';

const toInt = (v) => {
    const n = Math.floor(Number(v));
    return (isFinite(n) && n > 0) ? n : 0;
};

function sanitize(cfg) {
    if (!cfg || typeof cfg !== 'object') {
        return null;
    }

    const goods = {};
    if (Array.isArray(cfg.goods) && Array.isArray(cfg.goodIds)) {
        cfg.goodIds.forEach((id, i) => {
            if (typeof id === 'string' && /^[a-z]+$/.test(id)) {
                goods[id] = toInt(cfg.goods[i]);
            }
        });
    }

    return {
        transporter: toInt(cfg.transporter),
        freighter: toInt(cfg.freighter),
        freeTransporters: toInt(cfg.freeTransporters),
        freeFreighters: toInt(cfg.freeFreighters),
        mission: (typeof cfg.mission === 'string') ? cfg.mission : '',
        goods: goods,
        journeyDuration: Number(cfg.journeyDuration) || 0,
        distance: (cfg.distance === 0 || Number(cfg.distance) > 0) ? Number(cfg.distance) : null,
        source: 'game'
    };
}

function requestFromPage(timeout) {
    const nonce = Math.random().toString(36).slice(2);

    return new Promise((resolve) => {
        let timer = null;
        const onMessage = (event) => {
            if (event.source !== window || !event.data || event.data.type !== MSG_TYPE || event.data.nonce !== nonce) {
                return;
            }
            finish(sanitize(event.data.cfg));
        };
        const finish = (cfg) => {
            window.removeEventListener('message', onMessage);
            clearTimeout(timer);
            resolve(cfg);
        };

        timer = setTimeout(() => finish(null), timeout);
        window.addEventListener('message', onMessage);

        // Read-only: copies a few numbers out of the game's own config object.
        execute_js(`(function(){var c=window.transportConfig;window.postMessage({type:'${MSG_TYPE}',nonce:'${nonce}',cfg:c?{` +
            `transporter:c.maxCapacityPerTransport,freighter:c.freighterCapacity,` +
            `freeTransporters:c.availableTransporters,freeFreighters:c.freeFreighters,` +
            `mission:c.missionName,goods:c.currentCityTradeGoods,goodIds:c.oldTradeGoodIdentifiers,` +
            `journeyDuration:c.journeyDuration,distance:c.distance}:null},'*');})();`);
    });
}

// Fallback: the cargo modifier tooltip lists "<cargo ship>: N, <freighter>: M" (localized, already scaled by the draft slider).
function readFromDom() {
    const title = $('.js_capacityModifier').attr('title') || '';
    const nums = [];
    title.replace(/:\s*(\d[\d.,  ]*)/g, (m, n) => {
        nums.push(getInt(n));
    });

    const draft = getDraftFactor();
    if (nums.length < 1 || !nums[0]) {
        return null;
    }

    return {
        transporter: Math.round(nums[0] / draft),
        freighter: nums[1] ? Math.round(nums[1] / draft) : 0,
        freeTransporters: 0,
        freeFreighters: 0,
        mission: '',
        goods: {},
        source: 'page text'
    };
}

/** Draft ("capacity per ship") slider: 5 of 5 = full cargo, each step below removes 20%. */
export function getDraftFactor() {
    const max = getInt($('#max_capacity').val()) || 5;
    const $v = $('#textfield_capacity');
    if (!$v.length) {
        return 1;
    }

    const v = Math.min(max, Math.max(1, getInt($v.val()) || max));
    return v / max;
}

export function getCachedShipCapacity() {
    return getItem(CACHE_KEY);
}

/**
 * Returns { transporter, freighter, freeTransporters, freeFreighters, mission, goods, source }
 * or null if nothing could be read.
 */
export async function readShipConfig() {
    let cfg = await requestFromPage(1200);
    if (!cfg || !cfg.transporter) {
        // the view script may not have run yet
        await new Promise((r) => setTimeout(r, 400));
        cfg = await requestFromPage(1200);
    }

    if (!cfg || !cfg.transporter) {
        cfg = readFromDom();
    }

    const cached = getCachedShipCapacity();
    if (cfg && cfg.transporter) {
        if (!cfg.freighter && cached && cached.freighter) {
            cfg.freighter = cached.freighter;
        }
        setItem(CACHE_KEY, { transporter: cfg.transporter, freighter: cfg.freighter, at: _.now() });
        return cfg;
    }

    if (cached && cached.transporter) {
        return {
            transporter: cached.transporter,
            freighter: cached.freighter || 0,
            freeTransporters: 0,
            freeFreighters: 0,
            mission: '',
            goods: {},
            source: 'cache'
        };
    }

    return null;
}
