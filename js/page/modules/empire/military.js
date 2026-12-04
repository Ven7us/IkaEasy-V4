'use strict';

import Parent from './dummy.js';
import { execute_js } from '../../../utils.js';
import { Buildings } from '../../../const.js';
import * as EmpireCache from '../../../data/empireCache.js';
import * as EmpireRefresh from '../../../data/empireRefresh.js';
import {
    LAND_UNITS, NAVY_UNITS, unitName, missionLabel, GAME_UNIT_CLASSES, Relationship, emptyUnits, sumUnits,
    getLocations, loadGarrison, getGarrison, loadMovements, getMovements, stationedEventIds,
    loadProduction, getProduction, loadCombats, getCombats, unitImageCandidates, UNIT_SPRITES
} from '../../../data/militaryOverview.js';

function t(key, params) {
    return LANGUAGE.getLocalizedString(key, params);
}

function relLabel(rel) {
    return t(`mil.rel_${rel}`);
}

// UI state survives switching between Empire Manager tabs.
const ui = {
    subtab: 'overview',
    relFilter: 'all',
    branchFilter: 'all',
    collapsed: {}
};

// type -> index of the first image candidate not known to fail (shared across redraws)
const imageState = {};

function unitEntry(type, count) {
    const name = unitName(type);
    const sprite = UNIT_SPRITES[type];
    if (sprite) {
        return { type, name, count, sprite: sprite[0], spriteX: sprite[1] };
    }

    const candidates = unitImageCandidates(type).slice(imageState[type] || 0);
    const entry = { type, name, count, img: candidates[0], imgFallback: candidates.slice(1).join('|') };

    // the game's own icon class; the image list above is only used if the game's stylesheet lacks it
    if (GAME_UNIT_CLASSES[type] && !imageState[`${type}:noGameClass`]) {
        entry.gameClass = GAME_UNIT_CLASSES[type];
    }

    return entry;
}

function unitList(map, order) {
    return order.filter(t => map[t]).map(t => unitEntry(t, map[t]))
        .concat(_.keys(map).filter(t => order.indexOf(t) === -1 && map[t]).map(t => unitEntry(t, map[t])));
}

function unitsView(units) {
    return {
        land: unitList(units.land, LAND_UNITS),
        navy: unitList(units.navy, NAVY_UNITS),
        landTotal: _.sum(_.values(units.land)),
        navyTotal: _.sum(_.values(units.navy))
    };
}

function mergeUnits(target, units) {
    ['land', 'navy'].forEach((b) => {
        _.each(units[b], (cnt, type) => {
            target[b][type] = (target[b][type] || 0) + cnt;
        });
    });
}

function toEventId(id) {
    return parseInt(id, 10) || 0;
}

export function formatDuration(ms) {
    if (ms === null || ms === undefined) {
        return t('time.unknown');
    }

    if (ms <= 0) {
        return t('time.now');
    }

    let s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400); s %= 86400;
    const h = Math.floor(s / 3600); s %= 3600;
    const m = Math.floor(s / 60); s %= 60;
    const pad = n => (n < 10 ? `0${n}` : `${n}`);
    const [cd, ch, cm, cs] = ['char_day', 'char_hour', 'char_minute', 'char_second'].map(k => t(k));

    if (d) {
        return `${d}${cd} ${h}${ch} ${pad(m)}${cm}`;
    }

    if (h) {
        return `${h}${ch} ${pad(m)}${cm} ${pad(s)}${cs}`;
    }

    return `${m}${cm} ${pad(s)}${cs}`;
}

function formatClock(ts) {
    if (!ts) {
        return t('time.unknown');
    }

    const d = new Date(ts);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    if (d.toDateString() === new Date().toDateString()) {
        return time;
    }

    return `${d.toLocaleDateString([], { day: '2-digit', month: '2-digit' })} ${time}`;
}

class Module extends Parent {
    constructor(parent) {
        super(parent, 'military.ejs');

        this.drawUpdateFreq = 30000;
        this.loading = {};
        this.requestDraw = _.throttle(() => this.draw(), 500);
        this.tick = setInterval(() => this.updateCountdowns(), 1000);

        // Stored data is drawn first; only what is missing or stale is then loaded, and the view updates in place.
        // Data captured from the game or refreshed in the background also lands here.
        this.cacheEvent = `change.mil${_.uniqueId()}`;
        EmpireCache.on(this.cacheEvent, () => !this.destroyed && this.requestDraw());
        EmpireRefresh.events.on(`status.${this.cacheEvent.split('.')[1]}`, () => !this.destroyed && this.requestDraw());
        EmpireCache.init().then(() => {
            if (!this.destroyed) {
                this.requestDraw();
                this.ensureLoaded(ui.subtab);
            }
        });
    }

    async draw() {
        if (this.parent && this.parent.activeModule && this.parent.activeModule !== this) {
            return;
        }

        return super.draw();
    }

    /* -------------------------------------------------------------- */
    /* Loading                                                         */
    /* -------------------------------------------------------------- */

    async run(key, fn) {
        if (this.loading[key]) {
            return;
        }

        this.loading[key] = true;
        this.requestDraw();
        try {
            await fn();
        } catch (e) {
            console.error('[IkaEasy Military]', e);
        } finally {
            this.loading[key] = false;
            if (!this.destroyed) {
                this.requestDraw();
            }
        }
    }

    // Live refresh while the Empire Manager is open (see empire.js): re-read what the visible subtab shows.
    liveRefresh() {
        return this.ensureLoaded(ui.subtab, true);
    }

    ensureLoaded(subtab, force = false) {
        const withRedraw = p => p.then(() => !this.destroyed && this.requestDraw());
        // With background refresh on, stale entries are left to it (stored data stays on screen, marked
        // "updating" while it is re-read); only what was never loaded is read here.
        const bg = !force && EmpireRefresh.enabled();
        const needed = e => !bg || !(e && e.at);
        if (bg) {
            EmpireRefresh.soon();
            if (!this.subtabEntries(subtab).some(needed)) {
                return;
            }
        }

        switch (subtab) {
            case 'overview':
                return this.run('overview', async () => {
                    // movements and every location's troops at once
                    const loads = [];
                    if (needed(getMovements())) {
                        loads.push(withRedraw(loadMovements(force)));
                    }
                    for (const loc of getLocations()) {
                        if (needed(getGarrison(loc.id))) {
                            loads.push(withRedraw(loadGarrison(loc, force)));
                        }
                    }
                    await Promise.all(loads);
                });
                break;

            case 'production':
                return this.run('production', async () => {
                    await Promise.all(getLocations()
                        .filter(l => l.relationship === Relationship.OWN && needed(getProduction(l.id)))
                        .map(l => withRedraw(loadProduction(l.id, force))));
                });
                break;

            case 'movements':
                return this.run('movements', async () => {
                    if (needed(getMovements())) {
                        await withRedraw(loadMovements(force));
                    }
                });
                break;

            case 'battles':
                return this.run('battles', async () => {
                    await Promise.all([
                        needed(getMovements()) && withRedraw(loadMovements(force)),
                        needed(getCombats()) && withRedraw(loadCombats(force))
                    ]);
                });
                break;
        }
    }

    /* -------------------------------------------------------------- */
    /* View models                                                     */
    /* -------------------------------------------------------------- */

    async getRenderData(callback) {
        const data = {
            subtab: ui.subtab,
            relFilter: ui.relFilter,
            branchFilter: ui.branchFilter,
            loading: !!this.loading[ui.subtab],
            movementsInfo: this.movementsStatus()
        };

        let vm;
        switch (ui.subtab) {
            case 'production': vm = this.productionView(); break;
            case 'movements': vm = this.movementsView(); break;
            case 'battles': vm = this.battlesView(); break;
            default: vm = this.overviewView();
        }

        _.assign(data, vm);
        data.lastUpdated = data.lastUpdatedTs ? `${formatClock(data.lastUpdatedTs)} (${EmpireCache.ago(data.lastUpdatedTs)})` : null;
        data.stale = !!data.lastUpdatedTs && EmpireCache.isStale(data.lastUpdatedTs);
        // a background cycle that will reach this sub-tab's stale data also counts as "updating"
        data.updating = !data.loading && (this.subtabUpdating(ui.subtab) || (data.stale && EmpireRefresh.isRefreshing()));
        await callback(data);
    }

    subtabEntries(subtab) {
        const locations = getLocations();
        switch (subtab) {
            case 'overview':
                return [getMovements()].concat(locations.map(l => getGarrison(l.id)));
            case 'production':
                return locations.filter(l => l.relationship === Relationship.OWN).map(l => getProduction(l.id));
            case 'movements':
                return [getMovements()];
            case 'battles':
                return [getMovements(), getCombats()];
        }

        return [];
    }

    // Something of this sub-tab is being re-read (background refresh or a retry) while cached data is shown.
    subtabUpdating(subtab) {
        const loading = e => !!(e && e.status === 'loading');
        const locations = getLocations();

        switch (subtab) {
            case 'overview':
                return loading(getMovements()) || locations.some(l => loading(getGarrison(l.id)));
            case 'production':
                return locations.some(l => loading(getProduction(l.id)));
            case 'movements':
                return loading(getMovements());
            case 'battles':
                return loading(getMovements()) || loading(getCombats());
        }

        return false;
    }

    entryState(entry) {
        const has = !!(entry && entry.at);
        return {
            updating: !!(entry && entry.status === 'loading' && has),
            stale: has && (EmpireCache.isStale(entry.at) || !!entry.partial),
            ago: has ? EmpireCache.ago(entry.at) : null
        };
    }

    movementsStatus() {
        const m = getMovements();
        return m ? { status: m.status, error: m.error } : { status: 'none' };
    }

    ownMovements() {
        const m = getMovements();
        if (!m || !m.list) {
            return [];
        }

        return m.list.filter(mv => mv.own && !mv.hostile);
    }

    overviewView() {
        const locations = getLocations();
        const moves = (getMovements() && getMovements().list) || [];
        const selected = Front.data.cities.selectedCityId;

        const stationed = emptyUnits();
        const transit = emptyUnits();
        const production = emptyUnits();
        let oldest = null;
        let failed = 0;

        // troops already counted as stationed (relatedCities withdraw link) are not added again as in transit
        const stationedIds = stationedEventIds();
        this.ownMovements().filter(m => !stationedIds.has(toEventId(m.id))).forEach(m => mergeUnits(transit, m.units));
        locations.filter(l => l.relationship === Relationship.OWN).forEach((l) => {
            const p = getProduction(l.id);
            p && p.queues && p.queues.forEach(q => q.items.forEach(i => mergeUnits(production, i.units)));
        });

        let rows = locations.map((loc) => {
            const g = getGarrison(loc.id);
            const units = (g && g.units) || emptyUnits();
            // cached units being re-read still count (status 'loading' keeps the last good data)
            if (g && g.units && g.at && (g.status === 'ok' || g.status === 'loading')) {
                mergeUnits(stationed, units);
                oldest = oldest === null ? g.at : Math.min(oldest, g.at);
            }
            if (g && g.status === 'error') {
                failed++;
            }

            const activity = moves.filter(m => m.origin.cityId === loc.id || m.target.cityId === loc.id);
            const view = unitsView(units);

            return _.assign({}, loc, view, this.entryState(g), {
                relLabel: relLabel(loc.relationship),
                status: g ? g.status : 'pending',
                error: g ? g.error : null,
                hasData: !!(g && g.units),
                total: view.landTotal + view.navyTotal,
                incoming: activity.filter(m => m.hostile).length,
                activity: activity.length,
                collapsed: !!ui.collapsed[loc.id],
                isCurrent: loc.id === selected
            });
        });

        rows = rows.filter(r => ui.relFilter === 'all' || r.relationship === ui.relFilter);
        rows = _.orderBy(rows,
            [r => r.incoming, r => r.activity > 0, r => r.total > 0, r => r.relationship === Relationship.OWN, r => r.total],
            ['desc', 'desc', 'desc', 'desc', 'desc']);

        const p = getMovements();
        return {
            locations: rows,
            totals: {
                stationed: unitsView(stationed),
                transit: unitsView(transit),
                production: unitsView(production)
            },
            transitKnown: !!(p && p.list),
            transitState: this.entryState(p),
            productionKnown: locations.some(l => getProduction(l.id)),
            failed,
            lastUpdatedTs: oldest
        };
    }

    productionView() {
        const own = getLocations().filter(l => l.relationship === Relationship.OWN);
        const land = [];
        const navy = [];
        const summary = { landQueued: 0, shipsQueued: 0, activeBarracks: 0, activeShipyards: 0 };
        const problems = [];
        let oldest = null;

        own.forEach((loc) => {
            const p = getProduction(loc.id);
            if (!p) {
                return;
            }

            if (p.at && (p.status === 'ok' || p.status === 'loading')) {
                oldest = oldest === null ? p.at : Math.min(oldest, p.at);
            }

            if (p.error) {
                problems.push({ id: loc.id, name: loc.name, error: p.error });
            }

            (p.queues || []).forEach((q) => {
                if (!q.items.length) {
                    return;
                }

                const isNavy = q.kind === Buildings.SHIPYARD;
                const items = q.items.map((item, idx) => {
                    const v = unitsView(item.units);
                    const total = v.landTotal + v.navyTotal;
                    if (isNavy) {
                        summary.shipsQueued += total;
                    } else {
                        summary.landQueued += total;
                    }

                    return {
                        order: idx + 1,
                        current: item.current,
                        units: isNavy ? v.navy.concat(v.land) : v.land.concat(v.navy),
                        total,
                        endsAt: item.endsAt,
                        eta: formatClock(item.endsAt),
                        approx: item.approx
                    };
                });

                if (isNavy) {
                    summary.activeShipyards++;
                } else {
                    summary.activeBarracks++;
                }

                (isNavy ? navy : land).push(_.assign(this.entryState({ status: p.status, at: q.at || p.at }), {
                    cityId: loc.id,
                    cityName: loc.name,
                    coords: loc.coords,
                    building: isNavy ? t('mil.shipyard') : t('mil.barracks'),
                    cached: q.cached,
                    error: q.error || null,
                    items
                }));
            });
        });

        const idle = own.filter((loc) => {
            const p = getProduction(loc.id);
            return p && p.status === 'ok' && !(p.queues || []).some(q => q.items.length);
        }).map(l => l.name);

        const pending = own.filter(loc => !getProduction(loc.id) || getProduction(loc.id).status === 'loading').length;

        return {
            land: ui.branchFilter === 'navy' ? [] : land,
            navy: ui.branchFilter === 'land' ? [] : navy,
            summary,
            idle,
            pending,
            problems,
            lastUpdatedTs: oldest
        };
    }

    movementView(m) {
        const from = m.returning ? m.target : m.origin;
        const to = m.returning ? m.origin : m.target;
        const v = unitsView(m.units);
        // translated now (cached movements may come from a session in another language)
        const mission = missionLabel(m.missionKey, m.missionText);

        return {
            id: m.id,
            fromName: from.name,
            fromOwner: from.avatarName,
            toName: to.name,
            toOwner: to.avatarName,
            toRel: to.relationship ? relLabel(to.relationship) : (m.hostile ? t('mil.rel_hostile') : t('mil.rel_foreign')),
            missionLabel: m.returning ? t('mil.returning_mission', { MISSION: mission }) : mission,
            missionText: m.missionText,
            branch: m.branch,
            returning: m.returning,
            hostile: m.hostile,
            own: m.own,
            engaged: m.engaged,
            arrival: m.arrival,
            eta: formatClock(m.arrival),
            departure: m.departure ? formatClock(m.departure) : null,
            unitCount: m.unitCount,
            transports: m.transports,
            units: v.land.concat(v.navy)
        };
    }

    movementsView() {
        const m = getMovements();
        let list = (m && m.list) || [];

        list = list.filter((mv) => {
            if (ui.branchFilter === 'land') {
                return mv.branch === 'land' || mv.branch === 'mixed';
            }
            if (ui.branchFilter === 'navy') {
                return mv.branch === 'navy' || mv.branch === 'mixed';
            }
            return true;
        });

        list = _.sortBy(list, mv => mv.arrival || Infinity).map(mv => this.movementView(mv));

        return {
            incoming: list.filter(mv => mv.hostile),
            own: list.filter(mv => !mv.hostile && mv.own),
            others: list.filter(mv => !mv.hostile && !mv.own),
            hasData: !!(m && m.list),
            error: m && m.error,
            lastUpdatedTs: m && m.status === 'ok' ? m.at : (m && m.list ? m.at : null)
        };
    }

    battlesView() {
        const m = getMovements();
        const c = getCombats();

        const engaged = ((m && m.list) || []).filter(mv => mv.engaged).map(mv => this.movementView(mv));
        const reports = (c && c.list) || [];

        const times = [m && m.list && m.at, c && c.list && c.at].filter(Boolean);
        const isSea = b => b.branch === 'navy';

        return {
            engagedLand: engaged.filter(b => !isSea(b)),
            engagedSea: engaged.filter(isSea),
            reportsRunning: reports.filter(r => r.running),
            reportsLand: reports.filter(r => !r.running && r.kind !== 'sea').slice(0, 15),
            reportsSea: reports.filter(r => !r.running && r.kind === 'sea').slice(0, 15),
            hasData: !!(m && m.list) || !!(c && c.list),
            movementsError: m && m.error,
            combatsError: c && c.error,
            lastUpdatedTs: times.length ? Math.min(...times) : null
        };
    }

    /* -------------------------------------------------------------- */
    /* Rendering helpers                                               */
    /* -------------------------------------------------------------- */

    afterRender() {
        this.updateCountdowns();
        this.bindUnitImages();
    }

    // Walks each image down its fallback list; the game answers unknown paths with a tiny placeholder, treat that as a miss.
    bindUnitImages() {
        // Game-class icons (e.g. the Spartan): scale the game's sprite into the 36 px cell. If the game's
        // stylesheet has no such class on this page, show the image fallback instead and remember that.
        this.$el.find('.ie-mil-unit-game').each((i, cell) => {
            const icon = cell.firstElementChild;
            const style = icon && window.getComputedStyle(icon);
            const w = icon ? icon.offsetWidth : 0;
            const h = icon ? icon.offsetHeight : 0;
            if (!style || style.backgroundImage === 'none' || !w || !h) {
                imageState[`${cell.getAttribute('data-type')}:noGameClass`] = true;
                cell.classList.add('ie-mil-unit-game-missing');
                const img = cell.nextElementSibling;
                if (img && img.tagName === 'IMG' && img.getAttribute('data-src')) {
                    img.src = img.getAttribute('data-src');
                    img.style.display = '';
                }
                return;
            }

            icon.style.transform = `scale(${Math.min(36 / w, 36 / h)})`;
        });

        const fail = (img) => {
            const rest = (img.getAttribute('data-fallback') || '').split('|').filter(Boolean);
            const type = img.getAttribute('data-type');
            if (!rest.length) {
                img.classList.add('ie-mil-unit-img-missing');
                return;
            }

            imageState[type] = Math.max(imageState[type] || 0, unitImageCandidates(type).indexOf(rest[0]));
            img.setAttribute('data-fallback', rest.slice(1).join('|'));
            img.src = rest[0];
        };

        const check = (img) => {
            if (img.naturalWidth < 8) {
                fail(img);
            }
        };

        this.$el.find('img.ie-mil-unit-img[src]').each((i, img) => {
            img.addEventListener('error', () => fail(img));
            img.addEventListener('load', () => check(img));
            if (img.complete) {
                check(img);
            }
        });
    }

    updateCountdowns() {
        if (!this.$el) {
            return;
        }

        this.$el.find('[data-end]').each((i, el) => {
            const end = parseInt(el.getAttribute('data-end'));
            if (!end) {
                return;
            }

            const left = end - _.now();
            el.textContent = (el.getAttribute('data-approx') ? '≈ ' : '') + formatDuration(left);
            el.classList.toggle('ie-mil-soon', left > 0 && left < 5 * 60000);
        });
    }

    onRegisterClickHandlers() {
        this.onClick('.ie-mil-subtabs .tab', (e) => {
            ui.subtab = $(e.currentTarget).data('subtab');
            this.ensureLoaded(ui.subtab);
            this.draw();
        });

        this.onClick('[data-rel-filter]', (e) => {
            e.preventDefault();
            ui.relFilter = $(e.currentTarget).data('rel-filter');
            this.draw();
        });

        this.onClick('[data-branch-filter]', (e) => {
            e.preventDefault();
            ui.branchFilter = $(e.currentTarget).data('branch-filter');
            this.draw();
        });

        this.onClick('.ie-mil-refresh', (e) => {
            e.preventDefault();
            this.ensureLoaded(ui.subtab, true);
        });

        this.onClick('.ie-mil-toggle', (e) => {
            const id = $(e.currentTarget).closest('[data-loc]').data('loc');
            ui.collapsed[id] = !ui.collapsed[id];
            this.draw();
        });

        this.onClick('.ie-mil-collapse-all', (e) => {
            e.preventDefault();
            const collapse = $(e.currentTarget).data('collapse') === 1;
            getLocations().forEach((l) => { ui.collapsed[l.id] = collapse; });
            this.draw();
        });

        this.onClick('.ie-mil-retry-city', (e) => {
            e.preventDefault();
            const id = parseInt($(e.currentTarget).data('city'));
            const loc = getLocations().find(l => l.id === id);
            if (loc) {
                loadGarrison(loc, true).then(() => this.requestDraw());
                this.requestDraw();
            }
        });

        this.onClick('.ie-mil-retry-production', (e) => {
            e.preventDefault();
            const id = parseInt($(e.currentTarget).data('city'));
            loadProduction(id, true).then(() => this.requestDraw());
            this.requestDraw();
        });

        this.onClick('.ie-mil-goto', (e) => {
            e.preventDefault();
            const id = parseInt($(e.currentTarget).data('city'));
            if (id && id !== Front.data.cities.selectedCityId) {
                this.changeCity(id);
            }
        });

        this.onClick('.ie-mil-open-battle', (e) => {
            e.preventDefault();
            const id = parseInt($(e.currentTarget).data('combat'));
            const param = $(e.currentTarget).data('param') === 'detailedCombatId' ? 'detailedCombatId' : 'combatId';
            if (id) {
                this.parent.close();
                execute_js(`ajaxHandlerCall('?view=militaryAdvisorReportView&${param}=${id}');`);
            }
        });

        this.onClick('.ie-mil-open-advisor', (e) => {
            e.preventDefault();
            this.parent.close();
            execute_js(`ajaxHandlerCall('?view=militaryAdvisor');`);
        });
    }

    onDestroy() {
        this.destroyed = true;
        clearInterval(this.tick);
        EmpireCache.off(this.cacheEvent);
        EmpireRefresh.events.off(`status.${this.cacheEvent.split('.')[1]}`);
    }
}

export default Module;
