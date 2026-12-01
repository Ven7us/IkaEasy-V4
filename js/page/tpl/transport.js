import Movement from '../../data/movement.js';
import Parent from './dummy.js';
import { getInt, parseTimeString } from '../../utils.js';
import { Resources, Movements } from '../../const.js';
import { readShipConfig, getDraftFactor } from '../../data/shipCapacity.js';
import { recordJourney } from '../../data/sailing.js';

// Amount buttons, in cargo-ship loads (at 500 per ship: -500, +500, +1000, +2000, +5000).
const SHIP_STEPS = [-1, 1, 2, 4, 10];
const RESOURCE_IDS = ['wood', 'wine', 'marble', 'glass', 'sulfur'];


class Page extends Parent {

    // Transport screen. colonize.js and takeOffer.js extend this class and still use the older helpers below.
    async init() {
        // Only the mercenary (ambrosia) ships are premium. The "Choose ships" box also holds the
        // cargo ship and Freighter sliders, so it must stay visible.
        this.ikariamPremiumToggle(['#setPremiumTransports .premiumTransporters', '#setPremiumTransports .js_premiumTransporterDescription']);

        if (!$('#css-ikaeasy-transport').length) {
            $('head').append(`<link id="css-ikaeasy-transport" href="${chrome.runtime.getURL('css/ikaeasy-transport.css')}" rel="stylesheet" type="text/css" />`);
        }

        const $goods = $('#transportGoods');
        if (!$goods.length || $goods.data('ie-transport')) {
            return;
        }
        $goods.data('ie-transport', true);

        this._ships = await readShipConfig();
        if (this._ships && this._ships.source === 'game' && this._ships.mission === 'transport' && this._ships.distance !== null) {
            // the game's own journey time measures this world's sailing speed for the map
            recordJourney(this._ships, this._city && this._city.cityId);
        }
        this.addShipInfo();

        if (this.options.get('transport_buttons', true)) {
            await this.addAmountButtons($goods);
        }

        this.updateMovements();
    }

    /* ---------- ship capacity ---------- */

    capacity() {
        const draft = getDraftFactor();
        const s = this._ships || {};
        return {
            transporter: Math.round((s.transporter || 0) * draft),
            freighter: Math.round((s.freighter || 0) * draft)
        };
    }

    selectedTransporters() {
        const $i = $('#selectedTransportersInput');
        return $i.length ? getInt($i.val()) : (this._ships ? this._ships.freeTransporters : 0);
    }

    selectedFreighters() {
        return getInt($('#selectedFreightersInput').val());
    }

    freeFreighters() {
        if (this._ships && this._ships.freeFreighters) {
            return this._ships.freeFreighters;
        }
        return getInt($('#js_GlobalMenu_freeFreighters').text());
    }

    addShipInfo() {
        const $box = $('#setPremiumTransports .content');
        if (!$box.length || $box.find('.ie-tr-shipinfo').length) {
            return;
        }

        const s = this._ships;
        let html;
        if (s && s.transporter) {
            const parts = [`Cargo ship: <b>${fmt(s.transporter)}</b>`];
            if (s.freighter) {
                parts.push(`Freighter: <b>${fmt(s.freighter)}</b>`);
            }
            html = `Capacity per ship, read from the game: ${parts.join(' &middot; ')}.`;
            if ($('#useFreighters').length && s.freighter) {
                html += ' Freighters sail slower; the game updates the journey time when you select them.';
            }
            if (s.source !== 'game') {
                html += ` <span class="ie-tr-muted">(from ${s.source})</span>`;
            }
        } else {
            html = '<span class="ie-tr-warn">IkaEasy could not read the ship capacity from this page. The amount buttons are off; the game\'s own controls still work.</span>';
        }

        $box.append(`<div class="ie-tr-shipinfo">${html}</div>`);
    }

    /* ---------- amount buttons ---------- */

    async addAmountButtons($container) {
        if (!this._ships || !this._ships.transporter) {
            return;
        }

        $container.addClass('ikaeasy-transport-wrap');

        const list = $('ul.resourceAssign li', $container);
        for (let i = 0; i < list.length; i++) {
            const $li = $(list[i]);
            const $input = $li.find('input.textfield');
            const res = RESOURCE_IDS.find((r) => $li.hasClass(r));

            // the game only makes a slider for goods the city actually has
            if (!res || !$input.length || $li.find('.ie-tr-amounts').length) {
                continue;
            }

            // ±1 ship keep the narrow "−" / "+" look of the old buttons
            const buttons = SHIP_STEPS.map((ships) => ({ ships: ships, freighters: 0, cls: Math.abs(ships) === 1 ? 'plus_minis' : '' }));
            if (this._ships.freighter && $('#useFreighters').length) {
                buttons.push({ ships: 0, freighters: 1, cls: 'ie-tr-freighter' });
            }

            const tpl = await this.render('transport-amounts', { buttons: buttons });
            // same spot as the old IkaEasy buttons: inside the slider row, styled by ikaeasy.css (.ikaeasy-transport-wrap)
            $li.find('.sliderinput').prepend(tpl);
            $li.append('<div class="ie-tr-hint" style="display: none"></div>');
        }

        this.refreshLabels();

        // the draft slider changes the cargo per ship, so labels follow it
        $container.on('mouseenter.ietr', () => this.refreshLabels());

        $container.on('click.ietr', '.ie-tr-btn', (e) => {
            e.preventDefault();
            const $btn = $(e.currentTarget);
            const $li = $btn.closest('li');
            this.onAmountClick($li, getInt($btn.attr('data-ships')), getInt($btn.attr('data-freighters')));
        });

        $container.on('click.ietr', '.ie-tr-add-freighters', (e) => {
            e.preventDefault();
            const $a = $(e.currentTarget);
            const $li = $a.closest('li');
            this.addFreightersFor($li, getInt($a.attr('data-freighters')), getInt($a.attr('data-target')));
        });
    }

    refreshLabels() {
        const cap = this.capacity();
        $('#transportGoods .ie-tr-btn').each((i, el) => {
            const $b = $(el);
            const ships = getInt($b.attr('data-ships'));
            const freighters = getInt($b.attr('data-freighters'));
            const sum = freighters ? freighters * cap.freighter : ships * cap.transporter;
            const sign = sum < 0 ? '−' : '+';

            $b.text(Math.abs(ships) === 1 ? sign : sign + shortAmount(Math.abs(sum)));
            $b.attr('title', freighters
                ? `${sign}${fmt(Math.abs(sum))}: one Freighter load`
                : `${sign}${fmt(Math.abs(sum))}: ${Math.abs(ships)} cargo ship${Math.abs(ships) === 1 ? '' : 's'}`);
        });
    }

    onAmountClick($li, ships, freighters) {
        const $input = $li.find('input.textfield');
        const cap = this.capacity();
        const step = cap.transporter;
        const val = getInt($input.val());
        let target;

        if (freighters) {
            target = val + freighters * cap.freighter;
        } else if (ships < 0) {
            // round down to a full ship first, then remove a ship
            target = (val % step) ? Math.floor(val / step) * step : val + ships * step;
        } else {
            // top up a partly filled ship first, so N ships really means N full loads
            target = (val % step) ? Math.ceil(val / step) * step + (ships - 1) * step : val + ships * step;
        }

        this.setAmount($li, Math.max(0, target));
    }

    setAmount($li, target) {
        const $input = $li.find('input.textfield');
        setGameInput($input[0], target);

        setTimeout(() => this.checkClamped($li, target), 80);
    }

    // The game caps every amount at the city's stock and the free cargo space. Explain a cap caused by cargo space.
    checkClamped($li, target) {
        const $hint = $li.find('.ie-tr-hint');
        const actual = getInt($li.find('input.textfield').val());
        $hint.empty().hide();

        if (actual >= target) {
            return;
        }

        const res = RESOURCE_IDS.find((r) => $li.hasClass(r));
        const stock = (this._ships && this._ships.goods && res in this._ships.goods) ? this._ships.goods[res] : null;
        if (stock !== null && actual >= stock) {
            $hint.text('That is all this city has.').show();
            return;
        }

        const cap = this.capacity();
        const reachable = (stock !== null) ? Math.min(target, stock) : target;
        const wanted = this.totalLoaded() + (reachable - actual);
        const cargoSpace = this.selectedTransporters() * cap.transporter;
        const free = this.freeFreighters();
        const selected = this.selectedFreighters();
        const needed = cap.freighter ? Math.ceil(Math.max(0, wanted - cargoSpace) / cap.freighter) : 0;

        if ($('#useFreighters').length && cap.freighter && needed > selected && selected < free) {
            const n = Math.min(needed, free);
            $hint.html(`Not enough cargo space. <a href="#" class="ie-tr-add-freighters" data-freighters="${n}" data-target="${reachable}">Use ${n} Freighter${n === 1 ? '' : 's'}</a>`).show();
        } else {
            $hint.text('Not enough cargo space for more.').show();
        }
    }

    // Only pre-fills the game's Freighter field and the amount. Sending stays with the player.
    addFreightersFor($li, freighters, target) {
        setGameInput(document.getElementById('selectedFreightersInput'), freighters);
        setTimeout(() => this.setAmount($li, target), 80);
    }

    totalLoaded() {
        let sum = 0;
        $('#transportGoods ul.resourceAssign input.textfield').each((i, el) => {
            sum += getInt(el.value);
        });
        return sum;
    }

    /* ---------- movement tracking ---------- */

    updateMovements() {
        let $form = $('#transportForm, #transport');
        $form.off('submit.ikaeasy').on('submit.ikaeasy', () => {
            let data = {
                id: -_.now(),
                type: 'own',
                mission: Movements.Mission.TRANSPORT,
                originCityId: this._city.cityId,
                originCityName: this._city.name,
                transports: getInt($('#transporterCount').val()) || 0,
                units: null,
                resources: {},
                stages: []
            };

            if ($form.find('input[name="destinationCityId"]').length) {
                data.targetCityId = parseInt($form.find('input[name="destinationCityId"]').val());
                data.targetCityName = $form.find('.journeyTarget').html().replace(/(<span.*?<\/span>)/, '').trim();
            }

            data.resources[Resources.WOOD]   = getInt($('#textfield_wood').val())   || 0;
            data.resources[Resources.WINE]   = getInt($('#textfield_wine').val())   || 0;
            data.resources[Resources.MARBLE] = getInt($('#textfield_marble').val()) || 0;
            data.resources[Resources.GLASS]  = getInt($('#textfield_glass').val())  || 0;
            data.resources[Resources.SULFUR] = getInt($('#textfield_sulfur').val()) || 0;

            if ($('#createColony').length) {
                data.isColonize = true;
                data.resources[Resources.WOOD] += 1250;
            }

            const loadingFinished = parseTimeString($('#loadingTime').text().trim());
            const routeTime = parseTimeString($('#journeyTime').text().trim());

            Front.on('form', (response) => {
                Front.off('form');

                _.each(response, (r) => {
                     if ((r[0] === 'provideFeedback') && (r[1][0].type === 10)) {
                         let movement = new Movement(data);
                         movement.addStage(Movements.Stage.LOADING, loadingFinished);
                         movement.addStage(Movements.Stage.EN_ROUTE, routeTime);

                         Front.ikaeasyData.addMovement(movement);
                         return false;
                     }
                });
            });
        });
    }

    /* ---------- older helpers, still used by colonize.js and takeOffer.js ---------- */

    moveTransportBtn($container) {
        if ($('#ikaeasy_tranport_btn').length) {
            return;
        }

        let $btn = $('#submit').parent().clone();
        $btn.find('input').attr('id', 'ikaeasy_tranport_btn');

        $container.after($btn);
        $container.after($('#missionSummary'));
        $container.after('<hr/>');
    }

    removeIkariamButtons() {
        if (this.options.get('transport_buttons', true)) {
            $('.minusPlusValueContainer').remove();
            $('#transportGoods').addClass('ikaeasy-transport-wrap');
            $('.button.minus', '.resourceAssign').remove();
            $('.button.plus', '.resourceAssign').remove();
        }
    }

    async updateMinMaxButtons($container) {
        if ($container.data('updated')) {
            return;
        }

        const list = $('ul.resourceAssign li', $container);
        for(let i = 0; i < list.length; i++) {
            const $el = $(list[i]);

            if (this.options.get('transport_buttons', true)) {
                await this.addTransportButtons($el);
            }

            let $setMax = $('a.setMax', $el).clone().removeAttr('id').replaceAll($('a.setMax', $el));
            let $setMin = $('a.setMin', $el).clone().removeAttr('id').replaceAll($('a.setMin', $el));

            $setMax.click((e) => {
                e.preventDefault();

                let $input = $('input', $el);
                let prevVal = parseInt($input.val());
                $input.val('999999999').focus().blur();

                let val = parseInt($input.val());
                if ((val % 500 !== 0) && (prevVal + 500 < val)) {
                    this.clickButton(-500, $input);
                }
            });

            $setMin.click((e) => {
                e.preventDefault();

                let $input = $('input', $el);
                let val = parseInt($input.val());

                if ((val > 500) && (val % 500 !== 0)) {
                    val -= (val % 500);
                } else {
                    val = 0;
                }

                $input.val(val).focus().blur();
            });
        }

        this.addButtonsEvent();
        $container.data('updated', true);
    }

    addButtonsEvent() {
        $('.ikaeasy_transport_button_trigger').click((e) => {
            let $el = $(e.currentTarget);
            let $input = $el.closest('.sliderinput').find('input');

            this.clickButton(parseInt($el.attr('data-sum')), $input)
        });
    }

    async addTransportButtons($el) {
        if ($el.find('.ikaeasy_resource').length) {
            return;
        }

        const tpl = await this.render('transport-buttons');
        const $box = $(tpl);
        $('div.sliderinput', $el).prepend($box);
    }

    clickButton(sum, $input) {
        let val = parseInt($input.val());

        if (sum === -500) {
            if ((val > 0) && (val % 500 !== 0)) {
                val -= (val % 500);
            } else {
                val += sum;
            }
        } else if (val % 500 === 0) {
            val += sum;
        } else {
            if (val % sum !== 0) {
                val += sum - (val % sum);
            } else {
                val += sum;
            }
        }

        $input.val(val).focus().blur();
    }
}

// thousands separator as the game shows it
function fmt(n) {
    const sep = (Front.data.localizationStrings && Front.data.localizationStrings.thousandSeperator) || ',';
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

// 500 -> "500", 2500 -> "2.5k", 50000 -> "50k"
function shortAmount(n) {
    if (n < 1000) {
        return String(n);
    }
    if (n < 1000000) {
        return `${Math.round(n / 100) / 10}k`;
    }
    return `${Math.round(n / 100000) / 10}M`;
}

// Types a value into one of the game's own number fields and lets the game's handlers validate it
// (they clamp to stock and free cargo space and move the slider). Never submits the form.
function setGameInput(input, value) {
    if (!input) {
        return;
    }

    input.value = String(value);
    $(input).focus();
    input.dispatchEvent(new Event('keyup', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    $(input).blur();
}

export default Page;
