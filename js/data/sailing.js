/**
 * World-aware sailing times.
 *
 * No speed table: the transport screen's own config has the real journey time and distance for a cargo ship.
 * From that we store seconds per map square, per origin city (the Sea Chart Archive is per city) and for the
 * world (latest measurement), cached per world/player. Map times use it and say "estimate" until measured.
 */
import { getItem, setItem } from '../utils.js';

const KEY = 'sailing_factor';
// what IkaEasy assumed before measuring: 20 minutes per square
const DEFAULT_PER_SQUARE = 1200;

function load() {
    return getItem(KEY) || { cities: {}, world: null, sameIsland: null };
}

/** cfg: { journeyDuration (s), distance (squares) } from the game's transportConfig. */
export function recordJourney(cfg, originCityId) {
    const duration = Number(cfg && cfg.journeyDuration);
    const distance = Number(cfg && cfg.distance);
    if (!isFinite(duration) || duration <= 0 || !isFinite(distance) || distance < 0) {
        return;
    }

    const s = load();
    const at = _.now();
    if (distance === 0) {
        s.sameIsland = { seconds: Math.round(duration), at };
    } else {
        const per = duration / distance;
        s.world = { per, at };
        if (originCityId) {
            s.cities[originCityId] = { per, at };
        }
    }
    setItem(KEY, s);
}

/** Cargo ship sailing time from a city over `distance` squares: { seconds, measured }. */
export function estimateSailing(originCityId, distance) {
    const s = load();
    if (distance === 0) {
        return s.sameIsland ? { seconds: s.sameIsland.seconds, measured: true } : { seconds: 600, measured: false };
    }

    const f = (originCityId && s.cities[originCityId]) || s.world;
    return f ? { seconds: Math.round(f.per * distance), measured: true } : { seconds: Math.round(DEFAULT_PER_SQUARE * distance), measured: false };
}
