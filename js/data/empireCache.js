/**
 * Persistent Empire Manager cache (chrome.storage.local), one record per player + world.
 *
 * Loaders keep their in-memory caches as before (registered here as "buckets") and commit every successful
 * result. On page load the last snapshot is put back into those buckets, so the Empire Manager draws at once
 * and only refreshes what is stale. Newer data always wins (by `at`), also between tabs of the same world.
 *
 * Worlds never mix: the storage key holds server, world, avatar and world name (all pages served from a local address share
 * 127.0.0.1), and the stored avatar + world name are checked again before anything is used.
 * City resources/buildings are not stored here; IkaEasy already persists them in its own "ikaeasy" record.
 */
import Event from '../helper/event.js';
import Options from '../helper/options.js';
import { getThisKey } from '../utils.js';

const SCHEMA = 1;
const SAVE_DELAY = 1500;
const MAX_AGE = 3 * 24 * 3600 * 1000;
const DEFAULT_INTERVAL_MIN = 5;

const events = new Event();
const buckets = {};     // name -> in-memory object owned by a loader
const snapshots = {};   // "bucket|path.to.entry" -> last good entry
let identity = null;
let readyPromise = null;
let saveTimer = null;
let unsaved = false;      // committed before init() knew the player / world

function currentIdentity() {
    const d = (typeof Front !== 'undefined' && Front.data) || {};
    const avatarId = parseInt(d.avatarId);
    if (!avatarId || !d.serverName) {
        return null;
    }

    return { avatarId, serverName: String(d.serverName) };
}

function sameIdentity(a, b) {
    return !!(a && b && a.avatarId === b.avatarId && a.serverName === b.serverName);
}

/** chrome.storage key for this player + world, e.g. "bg-s35-123456-empire_cache_Alpha". */
export function storageKey(name) {
    const id = identity || currentIdentity();
    if (!id) {
        return null;
    }

    return getThisKey(`${name}_${id.serverName.replace(/[^\w]+/g, '_')}`);
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/** Refresh threshold / background interval in ms (setting is in minutes, 2..120). */
export function interval() {
    let min = parseInt(Options.get('empire_bg_refresh_interval'));
    if (!min || isNaN(min)) {
        min = DEFAULT_INTERVAL_MIN;
    }

    return Math.min(Math.max(min, 2), 120) * 60000;
}

export function isStale(at) {
    return !at || _.now() - at > interval();
}

/** "just now", "4 min ago", "2 h 5 min ago", "3 d ago" */
export function ago(ts) {
    const t = (key, params) => LANGUAGE.getLocalizedString(key, params);
    if (!ts) {
        return t('time.never');
    }

    const min = Math.floor((_.now() - ts) / 60000);
    if (min < 1) {
        return t('time.just_now');
    }
    if (min < 60) {
        return t('time.min_ago', { MIN: min });
    }
    if (min < 1440) {
        return t('time.h_min_ago', { H: Math.floor(min / 60), MIN: min % 60 });
    }

    return t('time.d_ago', { D: Math.floor(min / 1440) });
}

/* ------------------------------------------------------------------ */
/* Buckets                                                             */
/* ------------------------------------------------------------------ */

function flatKey(name, path) {
    return `${name}|${path.join('.')}`;
}

function apply(key, entry) {
    const sep = key.indexOf('|');
    const target = buckets[key.slice(0, sep)];
    if (!target) {
        return false;
    }

    const path = key.slice(sep + 1).split('.');
    const current = _.get(target, path);
    if (current && (current.status === 'loading' || (current.at || 0) >= entry.at)) {
        return false;
    }

    _.set(target, path, _.cloneDeep(entry));
    return true;
}

/**
 * Registers a loader's in-memory cache object and returns it. Snapshots already loaded for it are applied.
 * Keep using the returned object (it is filled in place, never replaced).
 */
export function bucket(name, obj) {
    buckets[name] = obj;
    _.each(snapshots, (entry, key) => {
        if (key.indexOf(`${name}|`) === 0) {
            apply(key, entry);
        }
    });

    return obj;
}

/** Store a successful result. `path` is relative to the bucket, e.g. ['garrison', cityId]. */
export function commit(name, path, entry) {
    if (!entry || entry.status !== 'ok' || !entry.at) {
        return;
    }

    if (identity && !sameIdentity(identity, currentIdentity())) {
        return;
    }

    snapshots[flatKey(name, path.map(String))] = _.cloneDeep(entry);
    unsaved = !identity;
    scheduleSave();
    emitChange(name, path);
}

// Views redraw on this; a failing listener must not turn a successful load into an error.
function emitChange(name, path) {
    try {
        events.emit('change', [name, path]);
    } catch (e) {
        console.warn('[IkaEasy] Empire cache listener failed', e);
    }
}

export function on(evt, cb) {
    return events.on(evt, cb);
}

export function off(evt) {
    return events.off(evt);
}

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

function parse(raw) {
    if (!raw) {
        return null;
    }

    try {
        return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (e) {
        return null;
    }
}

// Merges a stored record; returns true if anything newer was taken over.
function load(record) {
    if (!record || record.v !== SCHEMA || !sameIdentity(record.meta, identity) || !record.entries) {
        return false;
    }

    let changed = false;
    const oldest = _.now() - MAX_AGE;
    _.each(record.entries, (entry, key) => {
        if (!entry || entry.status !== 'ok' || !(entry.at > oldest)) {
            return;
        }

        const have = snapshots[key];
        if (!have || have.at < entry.at) {
            snapshots[key] = entry;
            changed = apply(key, entry) || changed;
        }
    });

    return changed;
}

function scheduleSave() {
    if (saveTimer || !identity) {
        return;
    }

    saveTimer = setTimeout(() => {
        saveTimer = null;
        const key = storageKey('empire_cache');
        if (!key || !sameIdentity(identity, currentIdentity())) {
            return;
        }

        const oldest = _.now() - MAX_AGE;
        _.each(snapshots, (entry, k) => {
            if (!(entry.at > oldest)) {
                delete snapshots[k];
            }
        });

        // Stored as a JSON string like every other IkaEasy record (helper/storage.js parses all changes).
        const record = { v: SCHEMA, meta: identity, savedAt: _.now(), entries: snapshots };
        try {
            chrome.storage.local.set({ [key]: JSON.stringify(record) });
        } catch (e) {
            console.warn('[IkaEasy] Empire cache not saved', e);
        }
    }, SAVE_DELAY);
}

export function isReady() {
    return !!identity;
}

/** Loads the stored snapshot once per page (needs Front.data). Safe to call many times. */
export function init() {
    if (readyPromise) {
        return readyPromise;
    }

    const id = currentIdentity();
    if (!id) {
        return Promise.resolve(false);
    }

    identity = id;
    const key = storageKey('empire_cache');

    readyPromise = new Promise((resolve) => {
        try {
            chrome.storage.local.get(key, (res) => {
                try {
                    load(parse(res && res[key]));
                } catch (e) {
                    console.warn('[IkaEasy] Empire cache could not be read', e);
                }
                if (unsaved) {
                    unsaved = false;
                    scheduleSave();
                }
                resolve(true);
                emitChange('*', []);
            });
        } catch (e) {
            resolve(false);
        }

        // Another tab of the same world refreshed something: take over what is newer.
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area !== 'local' || !changes[key]) {
                return;
            }

            try {
                if (load(parse(changes[key].newValue))) {
                    emitChange('*', []);
                }
            } catch (e) {}
        });
    });

    return readyPromise;
}
