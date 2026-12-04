import Db from '../../../helper/db.js';
import Tooltip from '../../../helper/tooltip.js';
import Parent from './dummy.js';
import { Buildings } from '../../../const.js';
import { secondToTime, getItem, setItem } from '../../../utils.js';
import { getUpgradeCost, isMaxLevel, ensureTables } from '../../../data/buildingCosts.js';
import { refreshCity } from '../../../data/empireRefresh.js';

const DB = Db.db();

const ICON_W = 43;
const ICON_H = 41;
const ICON_CACHE_KEY = 'game_building_icons';

/**
 * The game's own button for a building, from the same 43x41 sprite IkaEasy's icons were taken from. The game's
 * stylesheet only draws it in the building help window (#buildingDetail .building_nav .button_building.<name>,
 * hover row 41px lower), so an invisible copy of that markup is measured: { url, pos, hoverPos, w, h }.
 * Fallback: the game's 40x40 building icon from its construction list. The last sprite result is kept per world.
 */
function gameBuildingIcon(building) {
    if (!/^[a-zA-Z]+$/.test(building || '')) {
        return null;
    }

    const wrap = document.createElement('div');
    wrap.id = 'buildingDetail';
    wrap.style.cssText = 'position: absolute; left: -9999px; top: -9999px; visibility: hidden;';
    wrap.innerHTML = `<div class="building_nav"><div class="button_building ${building}"></div>` +
        `<div class="button_building hover ${building}"></div></div>`;
    document.body.appendChild(wrap);
    const [btn, hover] = wrap.querySelectorAll('.button_building');
    const css = getComputedStyle(btn);
    const m = /url\(["']?([^"')]+)["']?\)/.exec(css.backgroundImage || '');
    const pos = css.backgroundPosition || '0px 0px';
    // without a rule for this building every button sits at 0 0 (the Town Hall): that is not a match
    const icon = (m && !/^0(px|%)? 0(px|%)?$/.test(pos.trim())) ? {
        url: m[1],
        pos: pos,
        hoverPos: getComputedStyle(hover).backgroundPosition || pos,
        w: parseFloat(css.width) || ICON_W,
        h: parseFloat(css.height) || ICON_H
    } : null;
    wrap.remove();

    const cache = getItem(ICON_CACHE_KEY) || {};
    if (icon) {
        if (!_.isEqual(cache[building], icon)) {
            cache[building] = icon;
            setItem(ICON_CACHE_KEY, cache);
        }
        return icon;
    }
    if (cache[building]) {
        return cache[building];
    }

    // the construction list's icon, same address on every world (relative, so it also works on a local address)
    const url = `/cdn/all/both/buildings/x40_y40/${building}.png`;
    return { url, pos: 'center', hoverPos: 'center', w: ICON_W, h: ICON_H };
}

class Module extends Parent {
    drawUpdateFreq = 60 * 1000; //1 min
    constructor(parent) {
        super(parent, 'buildings.ejs')
    }

    init() {
    }

    async getRenderData(callback) {
        const helpers = {
            getBuildingInfo: this._getBuildingInfo,
            getDiscount: this.getDiscount,
        };

        const data = {
            cities: this._cities,
            selectedCityId: this._data.cities.selectedCityId,
            manager: Front.ikaeasyData,
            buildings: {}
        };

        _.each(Buildings, (building) => {
            data.buildings[building] = Front.ikaeasyData.getBuildingInfo(building);
        });

        await callback(data, helpers);
    }

    afterRender() {
        this.updateTableWidth();
        this.showNewBuildingIcons();
        this.loadCostTables();
    }

    // Headers of buildings added after 2023 get the game's own building button (see gameBuildingIcon).
    showNewBuildingIcons() {
        this.$el.find('th.empire-building .ie-new-building').each((i, el) => {
            const icon = gameBuildingIcon($(el).closest('th').attr('data-building'));
            if (!icon) {
                return;
            }

            // the game's button may have another size than IkaEasy's 43x41 cells: scale it to fit
            const scale = Math.min(ICON_W / icon.w, ICON_H / icon.h);
            const $icon = $('<div class="ie-new-building-icon"></div>').css({
                position: 'absolute', left: 0, top: 0, width: icon.w, height: icon.h,
                backgroundImage: `url("${icon.url}")`, backgroundPosition: icon.pos, backgroundRepeat: 'no-repeat',
                transform: `scale(${scale})`, transformOrigin: '0 0'
            });
            $icon[0].style.setProperty('--ie-hover-pos', icon.hoverPos || icon.pos);
            $(el).empty().attr('style', 'position: relative; overflow: hidden; background-image: none;').append($icon);
        });

        // column hover (see onRegisterClickHandlers) switches to the game's highlighted row, like the sprite icons
        if (!document.getElementById('ie-new-building-style')) {
            $('head').append('<style id="ie-new-building-style">.ikaeasy-empire-wrapper .empire-building-hover ' +
                '.ie-new-building-icon { background-position: var(--ie-hover-pos) !important; }</style>');
        }
    }

    // Fetches the game's cost tables for any next level we don't know yet, then redraws once.
    async loadCostTables() {
        const needs = [];
        _.each(Front.ikaeasyData.ownCities, (city) => {
            _.each(city.buildings, (list, building) => {
                _.each(list, (b) => {
                    const done = b.completed && b.completed * 1000 < _.now();
                    const level = (parseInt(b.level) || 0) + ((b.completed && !done) ? 1 : 0) + (done ? 1 : 0);
                    needs.push({ building, level: level + 1 });
                });
            });
        });

        if (await ensureTables(needs)) {
            this.draw();
        }
    }

    _getBuildingInfo(city, building, discount) {
        let result = [];

        _.each(city.buildings[building], (b) => {
            let info = {
                name: b.name,
                building: b.building,
                position: b.position,

                level: b.level
            };

            info.is_upgrading = !!b.completed;
            if ((b.completed) && (b.completed * 1000 < _.now())) {
                // В случае если постройка здания завершена, но город еще не посещали
                info.level += 1;
                info.is_upgrading = false;
            }

            let lvl = (info.is_upgrading) ? info.level + 1 : info.level;
            // costs from the game (upgrade box or help table + reductions); old table only as a last resort
            let cost = isMaxLevel(b, building, lvl + 1) ? null : getUpgradeCost(city, building, lvl + 1, b.position);

            info.is_finished = isMaxLevel(b, building, lvl + 1);
            info.cost_unknown = !info.is_finished && !cost;
            info.resources_enough = false;

            if (cost) {
                info.cost_source = cost.source;
                info.time = cost.time;
                info.time_text = cost.time ? secondToTime(cost.time) : null;
                info.forge = cost.forge || 0;
                info.resources_enough = true;
                info.resources = {};
                _.each(cost.resources, (v, k) => {
                    if (v) {
                        info.resources[k] = {
                            amount: v,
                            enough: city.resources[k] >= v,
                            required: city.resources[k] - v
                        };

                        if (city.resources[k] < v) {
                            info.resources_enough = false;
                        }
                    }
                });
            }

            result.push(info);
        });

        return result;
    }

    // Фиксим размеры закиксифрованных ячеек чтобы скролл был только у зданий
    updateTableWidth() {
        this.$el.addClass('empire-calc-width');

        let $tr = this.$el.find('table tr:eq(0)');
        let w1 = $tr.find('th:eq(0)').width() + 4;
        let w2 = $tr.find('th:eq(1)').width();

        this.$el.css({marginLeft: w1 + w2 + 37});

        this.$el.find('th.empire_city').css('width', w1);
        this.$el.find('td.empire_city').css('width', w1 - 29); // Магическое число... методом научного тыка
        this.$el.find('.empire_transport').css('left', w1 + 28); // 16 + 12


        this.$el.removeClass('empire-calc-width');
    }

    onRegisterClickHandlers($el){
        this.onHover('.empire-building', (e) => {
            let $td = $(e.currentTarget);
            this.$el.find('.empire-building-hover').removeClass('empire-building-hover');

            if (e.type === 'mouseenter') {
                let idx = $td.index();
                _.each(this.$el.find('tr'), ($tr) => {
                    $($tr).find('td,th').eq(idx).addClass('empire-building-hover');
                });
            }
        });

        // Подготавливаем тултипы
        this.onHover('td.empire-building', async (e) => {
            let $b = $(e.currentTarget);
            if (!$b.data('data')) {
                return;
            }

            const tpl = await this.render('dummy/empire/tooltip/building', $b.data('data'));
            Tooltip.show(e, $b, $(tpl));
        });

        this.onClick('.empire-building-can-hover', (e) => {
            let $td = $(e.currentTarget);
            let cityId = $td.parent().data('id');

            Tooltip.hide();
            this.parent.close();
            this.openBuilding({
                building: $td.data('building'),
                position: $td.data('position'),
                cityId: cityId
            });
        });
    }

    getDiscount(city) {
        return city.getBuildingsCostDiscount();
    }

    // Live refresh while the Empire Manager is open (see empire.js): building levels come with each city's read
    async liveRefresh() {
        if (this.refreshing) {
            return;
        }
        this.refreshing = true;
        try {
            await Promise.all(Front.ikaeasyData.ownCities.map(c => refreshCity(c.cityId).catch(() => {})));
        } finally {
            this.refreshing = false;
        }
        if (!this.destroyed) {
            this.draw();
        }
    }

    onDestroy() {
        this.destroyed = true;
        Tooltip.hide();
        Front.ikaeasyData.off('update.empireBuildings');
    }
}

export default Module;
