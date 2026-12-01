/**
 * Local-address pages only: which Gameforge server and world a page belongs to.
 *
 * When the game is served from 127.0.0.1 / localhost, the address never names the real server,
 * so IkaEasy can't tell the server (e.g. "bg") or world (e.g. "s35") from the URL. When the same player
 * is opened on the real Gameforge site with this extension, we remember avatar + world name -> server/world
 * in extension storage (shared by both addresses) and reuse it on localhost. Only used for links such as
 * "Open a map"; storage keys are not changed.
 */
import { getServerDomain, getServerWorld } from '../utils.js';

const STORE_KEY = 'local_world_identity';

export function isLocalHost() {
    return /^(127\.0\.0\.1|localhost)$/i.test(top.location.hostname);
}

function identityKey() {
    const avatar = Front.data.avatarId;
    const name = Front.data.serverName;
    return (avatar && name) ? `${avatar}|${name}` : null;
}

// Earlier builds kept the same map under another key name ending in "_world_identity": move it over once.
function migrateOldKey(callback) {
    chrome.storage.local.get(null, (all) => {
        all = all || {};
        const old = Object.keys(all).find((k) => k !== STORE_KEY && /_world_identity$/.test(k));
        if (!old) {
            callback(all[STORE_KEY]);
            return;
        }

        const map = Object.assign({}, all[old], all[STORE_KEY]);
        chrome.storage.local.set({ [STORE_KEY]: map }, () => {
            chrome.storage.local.remove(old);
            callback(map);
        });
    });
}

/** On the Gameforge site: remember this player's server and world. */
export function rememberWorld() {
    if (isLocalHost()) {
        return;
    }

    const key = identityKey();
    const domain = getServerDomain();
    const world = getServerWorld();
    if (!key || !/^[a-z]+$/.test(domain) || !/^s\d+$/.test(world)) {
        return;
    }

    migrateOldKey((stored) => {
        const map = stored || {};
        const prev = map[key];
        if (!prev || prev.domain !== domain || prev.world !== world) {
            map[key] = { domain, world, at: Date.now() };
            chrome.storage.local.set({ [STORE_KEY]: map });
        }
    });
}

/** { domain, world, known } for the current page. On Gameforge it is read from the address. */
export function resolveWorld() {
    return new Promise((resolve) => {
        if (!isLocalHost()) {
            resolve({ domain: getServerDomain(), world: getServerWorld(), known: true });
            return;
        }

        const key = identityKey();
        migrateOldKey((map) => {
            const hit = key && map && map[key];
            resolve(hit ? { domain: hit.domain, world: hit.world, known: true } : { domain: null, world: null, known: false });
        });
    });
}
