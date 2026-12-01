'use strict';

import Parent from './dummy.js';
import { execute_js } from '../../../utils.js';
import { hideoutCities, getHideout, loadHideout } from '../../../data/espionage.js';

// Spies tab: read-only overview of every Spy hideout. Sending or recalling spies stays in the game's own window.
class Module extends Parent {
    constructor(parent) {
        super(parent, 'espionage.ejs');

        this.drawUpdateFreq = 30000;
        this.loading = false;
        this.requestDraw = _.throttle(() => this.draw(), 500);
        this.loadAll(false);
    }

    async draw() {
        if (this.parent && this.parent.activeModule && this.parent.activeModule !== this) {
            return;
        }
        return super.draw();
    }

    async loadAll(force) {
        if (this.loading) {
            return;
        }
        this.loading = true;
        this.requestDraw();
        try {
            for (const city of hideoutCities()) {
                if (this.destroyed) {
                    return;
                }
                if (city.position !== null) {
                    await loadHideout(city, force);
                    this.requestDraw();
                }
            }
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
        let lastUpdated = 0;

        hideoutCities().forEach((city) => {
            const h = getHideout(city.id);
            const row = _.assign({}, city, { hideout: h });
            cities.push(row);

            if (h && h.status === 'ok') {
                lastUpdated = Math.max(lastUpdated, h.at);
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
            lastUpdated: lastUpdated ? new Date(lastUpdated).toLocaleTimeString() : null,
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
    }
}

export default Module;
