import Parent from './dummy.js';
import Tooltip from '../../../helper/tooltip.js';
import * as EmpireCache from '../../../data/empireCache.js';
import * as EmpireRefresh from '../../../data/empireRefresh.js';
import { refreshCity, refreshPalace, isCityRefreshing } from '../../../data/empireRefresh.js';

class Module extends Parent {
    loaderEl = '#empire_sync';
    constructor(parent) {
        super(parent, 'resources.ejs');

        this.syncing = false;
        this.requestDraw = _.throttle(() => this.draw(), 500);

        // the background loop (started on page load) fills the rows in place while this tab is open
        this.statusEvent = `status.res${_.uniqueId()}`;
        EmpireRefresh.events.on(this.statusEvent, () => !this.destroyed && this.requestDraw());
    }

    init() {
    }

    async draw() {
        if (this.parent && this.parent.activeModule && this.parent.activeModule !== this) {
            return;
        }

        return super.draw();
    }

    async getRenderData(callback) {
        // Stored city data is shown at once; rows older than the refresh interval are marked and re-read.
        const rows = {};
        let oldest = null;
        let stale = 0;
        _.each(this._cities, (city) => {
            const at = Front.ikaeasyData.getCity(city.id).get('updatingTime') || 0;
            const isStale = EmpireCache.isStale(at);
            rows[city.id] = {
                stale: isStale,
                refreshing: isCityRefreshing(city.id),
                ago: EmpireCache.ago(at)
            };
            stale += isStale ? 1 : 0;
            oldest = oldest === null ? at : Math.min(oldest, at);
        });

        const data = {
            cities: this._cities,
            selectedCityId: this._data.cities.selectedCityId,
            manager: Front.ikaeasyData,
            rows,
            syncing: this.syncing || EmpireRefresh.isRefreshing(),
            staleCount: stale,
            lastUpdated: oldest ? EmpireCache.ago(oldest) : null
        };

        await callback(data);
    }

    afterFirstRender() {
        this.startDrawTimer();
        if (EmpireRefresh.enabled()) {
            // stale cities are left to the background loop: show what is stored, marked "updating"
            EmpireRefresh.soon();
        } else {
            this.syncAll(false);
        }
    }

    /**
     * Re-reads cities one by one through the shared, spaced-out request queue and redraws after each.
     * force = every city (Refresh button), otherwise only cities older than the refresh interval.
     */
    // Live refresh while the Empire Manager is open (see empire.js); skipped while a refresh is already running
    liveRefresh() {
        if (this.syncing) {
            return;
        }
        return this.syncAll(true);
    }

    async syncAll(force = false) {
        if (this.syncing) {
            this.pendingForce = this.pendingForce || force;
            return;
        }

        const cities = Front.ikaeasyData.ownCities.filter(c => force || EmpireCache.isStale(c.get('updatingTime')));
        const palace = force || EmpireRefresh.palaceNeeded();
        if (!cities.length && !palace) {
            return;
        }

        this.syncing = true;
        this.requestDraw();

        // all cities (and the palace) at once; each row is redrawn as its answer arrives
        const reads = cities.map(city => refreshCity(city.cityId).catch((e) => {
            console.warn(`[IkaEasy] Could not refresh city #${city.cityId}`, e);
        }).then(() => !this.destroyed && this.requestDraw()));

        if (palace) {
            EmpireRefresh.markPalaceRead();
            reads.push(refreshPalace().catch((e) => {
                console.warn('[IkaEasy] Palace sync failed', e);
            }));
        }

        this.requestDraw();
        await Promise.all(reads);

        this.syncing = false;
        if (!this.destroyed) {
            this.requestDraw();
            if (this.pendingForce) {
                this.pendingForce = false;
                this.syncAll(true);
            }
        }
    }

    onRegisterClickHandlers($el){
        this.onClick(this.loaderEl, (e) => {
            e.preventDefault();
            this.syncAll(true);
        });

        this.onHover('tbody td.empire-resource', async (e) => {
            let $td = $(e.currentTarget);
            if (!$td.data('resource')) {
                return;
            }

            let data = {
                resource : $td.data('resource'),
                amount   : $td.data('amount'),
                safe     : $td.data('safe'),
                capacity : $td.data('capacity'),
                percent : $td.data('percent'),
                production: $td.data('production'),
                hasProduction: $td.data('has-production')
            };

            const tpl = await this.render('dummy/empire/tooltip/resource', data);
            Tooltip.show(e, $td, $(tpl));
        });

        this.onHover('tbody td.empire-research', async (e) => {
            let $td = $(e.currentTarget);
            let cityId = $td.parent().data('id');
            let city = Front.ikaeasyData.getCity(cityId);

            const tpl = await this.render('dummy/empire/tooltip/research', { city: city });
            Tooltip.show(e, $td, $(tpl));
        });

        this.onHover('tbody td.empire-happiness', async (e) => {
            let $td = $(e.currentTarget);
            let cityId = $td.parent().data('id');
            let city = Front.ikaeasyData.getCity(cityId);
            let popData = city.getPopulationData();

            if (popData) {
                const tpl = await this.render('dummy/empire/tooltip/happiness', { popData: popData });
                Tooltip.show(e, $td, $(tpl));
            }
        });

        this.onHover('tbody td.empire-corruption', async (e) => {
            let $td = $(e.currentTarget);
            const tpl = await this.render('dummy/empire/tooltip/corruption', { });
            Tooltip.show(e, $td, $(tpl));
        });
    }

    onDestroy() {
        this.destroyed = true;
        EmpireRefresh.events.off(this.statusEvent);
        Tooltip.hide();
    }
}

export default Module;
