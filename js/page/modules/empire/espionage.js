'use strict';

import Parent from './dummy.js';
import { execute_js } from '../../../utils.js';
import { hideoutCities, getHideout, loadHideout } from '../../../data/espionage.js';
import * as EmpireCache from '../../../data/empireCache.js';
import * as EmpireRefresh from '../../../data/empireRefresh.js';

// Spies tab: read-only overview of every Spy hideout. Sending or recalling spies stays in the game's own window.
class Module extends Parent {
    constructor(parent) {
        super(parent, 'espionage.ejs');

        this.drawUpdateFreq = 30000;
        this.loading = false;
        this.requestDraw = _.throttle(() => this.draw(), 500);

        // stored data first, then only stale hideouts are re-read; captured / background data redraws in place
        this.cacheEvent = `change.spy${_.uniqueId()}`;
        EmpireCache.on(this.cacheEvent, () => !this.destroyed && this.requestDraw());
        EmpireRefresh.events.on(`status.${this.cacheEvent.split('.')[1]}`, () => !this.destroyed && this.requestDraw());
        EmpireCache.init().then(() => !this.destroyed && this.loadAll(false));
    }

    async draw() {
        if (this.parent && this.parent.activeModule && this.parent.activeModule !== this) {
            return;
        }
        return super.draw();
    }

    // Live refresh while the Empire Manager is open (see empire.js)
    liveRefresh() {
        return this.loadAll(true);
    }

    async loadAll(force) {
        if (this.loading) {
            return;
        }
        // With background refresh on, stale hideouts are left to it; only never-loaded ones are read here.
        const bg = !force && EmpireRefresh.enabled();
        const todo = hideoutCities().filter(c => c.position !== null && !(bg && getHideout(c.id) && getHideout(c.id).at));
        if (bg) {
            EmpireRefresh.soon();
        }
        if (!todo.length) {
            this.requestDraw();
            return;
        }

        this.loading = true;
        this.requestDraw();
        try {
            // every hideout at once, redrawn as each answer arrives
            await Promise.all(todo.map(city => loadHideout(city, force).catch((e) => console.error('[IkaEasy Spies]', e)).then(() => !this.destroyed && this.requestDraw())));
        } catch (e) {
            console.error('[IkaEasy Spies]', e);
        } finally {
            this.loading = false;
            if (!this.destroyed) {
                this.requestDraw();
            }
        }
    }

    async getRenderData(callback) {
        const cities = [];
        const missions = [];
        const totals = { max: 0, defending: 0, onMission: 0, training: 0 };
        let oldest = 0;
        let updating = false;

        hideoutCities().forEach((city) => {
            const h = getHideout(city.id);
            const hasData = !!(h && h.at && h.max !== undefined);
            const row = _.assign({}, city, {
                hideout: h,
                updating: !!(h && h.status === 'loading' && hasData),
                stale: hasData && EmpireCache.isStale(h.at),
                ago: hasData ? EmpireCache.ago(h.at) : null
            });
            cities.push(row);
            updating = updating || row.updating;

            if (h && (h.status === 'ok' || row.updating)) {
                oldest = oldest ? Math.min(oldest, h.at) : h.at;
                ['max', 'defending', 'onMission', 'training'].forEach((k) => {
                    totals[k] += h[k] || 0;
                });
                h.missions.forEach((m) => {
                    missions.push(_.assign({ fromId: city.id, fromName: city.name, fromPosition: city.position }, m));
                });
            }
        });

        await callback({
            loading: this.loading,
            cities,
            missions: _.sortBy(missions, ['coords', 'cityName']),
            totals,
            lastUpdated: oldest ? `${new Date(oldest).toLocaleTimeString()} (${EmpireCache.ago(oldest)})` : null,
            stale: !!oldest && EmpireCache.isStale(oldest),
            updating: (updating || (!!oldest && EmpireCache.isStale(oldest) && EmpireRefresh.isRefreshing())) && !this.loading,
            selectedCityId: Front.data.cities.selectedCityId
        });
    }

    onRegisterClickHandlers() {
        this.onClick('.ie-spy-refresh', (e) => {
            e.preventDefault();
            this.loadAll(true);
        });

        // opens the game's own Spy hideout window for that city
        this.onClick('.ie-spy-open', (e) => {
            e.preventDefault();
            const id = parseInt($(e.currentTarget).data('city'));
            const pos = parseInt($(e.currentTarget).data('position'));
            if (id && !isNaN(pos)) {
                this.parent.close();
                execute_js(`ajaxHandlerCall('?view=safehouse&cityId=${id}&position=${pos}&backgroundView=city&currentCityId=${id}');`);
            }
        });

        this.onClick('.ie-spy-goto', (e) => {
            e.preventDefault();
            const id = parseInt($(e.currentTarget).data('city'));
            if (id) {
                this.parent.close();
                execute_js(`ajaxHandlerCall('?view=island&cityId=${id}');`);
            }
        });
    }

    onDestroy() {
        this.destroyed = true;
        EmpireCache.off(this.cacheEvent);
        EmpireRefresh.events.off(`status.${this.cacheEvent.split('.')[1]}`);
    }
}

export default Module;
