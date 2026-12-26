// ==UserScript==
// @name         Autobark Order Items Helper
// @namespace    https://github.com/rom-i-max/parts-soft-helper
// @version      4.6
// @description  tested: Подсветка предоплаты, телефоны/WA/TG, печать счёта + оплаты/возвраты, кнопка «оплачен и выдан», количества и защита от дублей
// @author       rom-i-max
// @match        https://admin.autobark.ru/order_items*
// @updateURL    https://raw.githubusercontent.com/rom-i-max/parts-soft-helper/main/parts-soft-helper.user.js
// @downloadURL  https://raw.githubusercontent.com/rom-i-max/parts-soft-helper/main/parts-soft-helper.user.js
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // ==================== 1. НАСТРОЙКИ ====================
    const CONFIG = {
        highlightBgColor: '#ffe0e0',
        blinkBgColor: '#ff9999',
        triggerText: 'предоплата',
        enableBlink: true,
        blinkCount: 3,
        blinkIntervalMs: 250,

        phoneProtocol: 'callto:',
        phonePrefix: '+',

        copyPhoneWithPlus: true,
        iconSizePx: 15,
        toastDurationMs: 1300,
        ajaxRenderDelayMs: 150,

        // Модуль 4: Быстрая печать счёта
        printApiUrl: 'https://api.autobark.ru/sms/print_order.php',
        printApiKeyStorageKey: 'abPrintApiKey',
        printButtons: [
            { text: '🖨', title: 'Обычный счёт', bg: '#2b579a', query: '' },
            { text: '***', title: 'Скрыть артикулы (***)', bg: '#5a6268', query: '&mask=1' },
            { text: '$', title: 'С предоплатой ($)', bg: '#1e7e34', query: '&prepay=1' },
            { text: '$*', title: 'Предоплата + скрыть артикулы', bg: '#b85d19', query: '&prepay=1&mask=1' }
        ],

        // Модуль 5: Оплаты, выдача и отмена (порядок в массиве = порядок кнопок слева направо)
        paymentIncomeType: 'Наличный расчет', // также: 'Безналичный расчет', 'Через Интернет'
        paymentButtons: [
            { kind: 'paid_issued', text: 'оплачен и выдан', bg: '#146c43', title: 'Оплатить сумму заказа, проставить количества и перевести заказ в «Выдано»' },
            { kind: 'order', text: 'оплачен', bg: '#1e7e34', title: 'Внести на баланс клиента сумму заказа' },
            { kind: 'custom', text: 'внести сумму', bg: '#2b579a', title: 'Внести сумму: положительную — оплата, отрицательную — возврат' },
            { kind: 'debt', text: 'закрыть долг', bg: '#b85d19', title: 'Погасить долг клиента по свежему балансу до нуля' }
        ],
        historyStorageKey: 'abPayHistoryV1',
        repeatPayCooldownMs: 60 * 1000,

        // Автоматически проставлять количества при ручной смене статуса на «Готов к выдаче» (id 7)
        autoFillQuantitiesOnReadyStatus: true,
        readyForPickupStatusId: 7,
        issuedStatusId: 8 // «Выдано» (проверено по селекту статусов)
    };

    const URL_TEMPLATES = {
        waWebSend: (digits) => 'https://web.whatsapp.com/send?phone=' + digits,
        tgDirectApp: (digits) => 'tg://resolve?phone=' + digits
    };

    const ICONS = {
        copy: {
            viewBox: '0 0 16 16',
            shapes: [
                { tag: 'path', d: 'M3 5.5V13.5H10.5', stroke: '#555', 'stroke-width': '1.4', 'stroke-linecap': 'square', fill: 'none' },
                { tag: 'path', d: 'M5.5 2.5H10.5L13 5V11.5H5.5V2.5Z', fill: '#fff', stroke: '#333', 'stroke-width': '1.3' },
                { tag: 'path', d: 'M10 2.5V5.5H13', fill: '#333' }
            ]
        },
        telegram: {
            viewBox: '0 0 24 24',
            shapes: [
                { tag: 'circle', cx: '12', cy: '12', r: '11', fill: '#26A5E4' },
                { tag: 'path', d: 'M17.5 7.2L15.4 17.1C15.2 17.8 14.8 18 14.2 17.6L10.9 15.2L9.3 16.7C9.1 16.9 8.9 17.1 8.5 17.1L8.8 13.7L14.9 8.2C15.2 7.9 14.8 7.8 14.5 8.1L6.9 12.8L3.6 11.8C2.9 11.6 2.9 11.1 3.8 10.7L16.6 5.8C17.2 5.6 17.7 6 17.5 7.2Z', fill: '#fff' }
            ]
        }
    };

    // ==================== 2. ФАБРИКА ЭЛЕМЕНТОВ И УТИЛИТЫ ====================

    function createSvgIcon(iconDef, sizePx) {
        const svgNS = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('viewBox', iconDef.viewBox);
        svg.setAttribute('width', String(sizePx));
        svg.setAttribute('height', String(sizePx));
        svg.style.display = 'block';
        svg.style.width = '100%';
        svg.style.height = '100%';

        iconDef.shapes.forEach((shapeData) => {
            const shape = document.createElementNS(svgNS, shapeData.tag);
            Object.entries(shapeData).forEach(([attr, val]) => {
                if (attr !== 'tag') shape.setAttribute(attr, val);
            });
            svg.append(shape);
        });
        return svg;
    }

    function createActionControl({ tag = 'button', title, href, iconDef, onClick }) {
        const el = document.createElement(tag);
        if (tag === 'button') el.type = 'button';
        if (href) el.href = href;
        if (title) el.title = title;

        Object.assign(el.style, {
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: CONFIG.iconSizePx + 'px', height: CONFIG.iconSizePx + 'px',
            minWidth: CONFIG.iconSizePx + 'px', minHeight: CONFIG.iconSizePx + 'px',
            flexShrink: '0', marginLeft: '4px', padding: '0', border: 'none',
            background: 'transparent', verticalAlign: 'middle', cursor: 'pointer',
            textDecoration: 'none', transition: 'transform 0.12s ease'
        });

        el.append(createSvgIcon(iconDef, CONFIG.iconSizePx));
        el.addEventListener('mouseenter', () => { el.style.transform = 'scale(1.12)'; });
        el.addEventListener('mouseleave', () => { el.style.transform = 'scale(1)'; });
        if (onClick) el.addEventListener('click', onClick);
        return el;
    }

    function showCopiedToast(anchorEl, text) {
        const toast = document.createElement('div');
        toast.textContent = text || 'Скопировано';
        const rect = anchorEl.getBoundingClientRect();
        Object.assign(toast.style, {
            position: 'fixed', left: (rect.left + rect.width / 2) + 'px', top: (rect.top - 26) + 'px',
            transform: 'translateX(-50%)', background: '#24292f', color: '#fff', fontSize: '11px',
            lineHeight: '1', padding: '5px 8px', borderRadius: '4px', whiteSpace: 'nowrap',
            zIndex: '99999', pointerEvents: 'none', boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
            opacity: '1', transition: 'opacity 0.2s ease, transform 0.2s ease'
        });
        document.body.append(toast);
        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateX(-50%) translateY(-4px)';
            setTimeout(() => toast.remove(), 220);
        }, CONFIG.toastDurationMs);
    }

    async function copyToClipboard(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch (e) {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.append(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
        }
    }

    function openTelegramAppDirect(digits) {
        const frame = document.createElement('if' + 'rame');
        frame.style.display = 'none';
        frame.src = URL_TEMPLATES.tgDirectApp(digits);
        document.body.append(frame);
        setTimeout(() => frame.remove(), 2000);
    }

    // ==================== 3. ИСХОДНЫЕ МОДУЛИ ====================

    function highlightPrepaymentOrders() {
        const TRIGGER_SELECTOR = 'div.order-info-customer > div.ma-customer__important > dl:nth-child(3) > dd';
        document.querySelectorAll('.ma-orders__order-item__head').forEach((head) => {
            if (head.dataset.tmHighlighted === 'true') return;
            const triggerEl = head.querySelector(TRIGGER_SELECTOR);
            if (!triggerEl) return;
            const value = triggerEl.textContent.trim().toLowerCase();
            if (value !== CONFIG.triggerText.toLowerCase()) return;

            head.dataset.tmHighlighted = 'true';
            head.style.transition = 'background-color 0.15s ease';
            const originalBg = head.style.backgroundColor;
            if (!CONFIG.enableBlink) {
                head.style.backgroundColor = CONFIG.highlightBgColor;
                return;
            }
            let toggleCount = 0;
            const maxToggles = CONFIG.blinkCount * 2;
            const timer = setInterval(() => {
                const isHighlighted = toggleCount % 2 === 0;
                head.style.backgroundColor = isHighlighted ? CONFIG.blinkBgColor : originalBg;
                toggleCount++;
                if (toggleCount >= maxToggles) {
                    clearInterval(timer);
                    head.style.backgroundColor = CONFIG.highlightBgColor;
                }
            }, CONFIG.blinkIntervalMs);
        });
    }

    function fixPhoneLinks() {
        document.querySelectorAll('a[data-phone-link]').forEach((link) => {
            if (link.dataset.tmPhoneFixed === 'true') return;
            const rawDigits = link.dataset.phoneLink.replace(/\D/g, '');
            if (!rawDigits) return;
            link.href = CONFIG.phoneProtocol + CONFIG.phonePrefix + rawDigits;
            link.dataset.tmPhoneFixed = 'true';
        });
    }

    function enhancePhoneAndMessengers() {
        document.querySelectorAll('a[data-phone-link]').forEach((phoneLink) => {
            if (phoneLink.dataset.tmMessengersAdded === 'true') return;
            const digits = phoneLink.dataset.phoneLink.replace(/\D/g, '');
            if (!digits) return;
            const numberToCopy = CONFIG.copyPhoneWithPlus ? ('+' + digits) : digits;
            const container = phoneLink.parentElement;
            if (!container) return;

            const copyBtn = createActionControl({
                tag: 'button', title: 'Скопировать номер (' + numberToCopy + ')', iconDef: ICONS.copy,
                onClick: (e) => {
                    e.preventDefault(); e.stopPropagation();
                    copyToClipboard(numberToCopy);
                    showCopiedToast(copyBtn, 'Скопировано');
                }
            });
            phoneLink.after(copyBtn);

            const waLink = container.querySelector('a.whatsapp-link, a[href*="whatsapp"], a[href*="wa' + '.me"]');
            if (waLink) {
                waLink.title = 'Скопировать ссылку WhatsApp Web';
                waLink.addEventListener('click', (e) => {
                    e.preventDefault(); e.stopPropagation();
                    copyToClipboard(URL_TEMPLATES.waWebSend(digits));
                    showCopiedToast(waLink, 'Скопировано');
                });
            }

            const tgBtn = createActionControl({
                tag: 'a', href: URL_TEMPLATES.tgDirectApp(digits),
                title: 'Открыть в Telegram Desktop (+' + digits + ')', iconDef: ICONS.telegram,
                onClick: (e) => {
                    e.preventDefault(); e.stopPropagation();
                    openTelegramAppDirect(digits);
                }
            });
            (waLink || copyBtn).after(tgBtn);
            phoneLink.dataset.tmMessengersAdded = 'true';
        });
    }

    function extractOrderId(box) {
        const link = box.querySelector('.order-info-link');
        if (link && link.innerText.trim()) return link.innerText.trim();
        const input = box.querySelector('input[name="bill[order_id]"]');
        if (input && input.value) return input.value.trim();
        const match = box.innerText.match(/[0-9]{3,}/);
        return match ? match[0] : null;
    }

    function getPrintApiKey() {
        try { return localStorage.getItem(CONFIG.printApiKeyStorageKey) || ''; } catch (e) { return ''; }
    }

    function setPrintApiKey(value) {
        try { localStorage.setItem(CONFIG.printApiKeyStorageKey, value); } catch (e) {}
    }

    function requestPrintApiKey(forcePrompt) {
        const current = getPrintApiKey();
        if (!forcePrompt && current) return current;
        const entered = prompt(forcePrompt ? 'Введите новый API-ключ для печати счёта:' : 'Введите API-ключ для печати счёта:', current || '');
        if (entered === null) return null;
        const trimmed = entered.trim();
        if (!trimmed) return null;
        setPrintApiKey(trimmed);
        return trimmed;
    }

    function injectPrintButtons() {
        document.querySelectorAll('.order-id').forEach(function(box) {
            if (box.querySelector('.ab-print-group')) return;
            const orderId = extractOrderId(box);
            if (!orderId) return;

            const group = document.createElement('div');
            group.className = 'ab-print-group';
            Object.assign(group.style, { display: 'flex', gap: '2px', marginTop: '3px', width: '100%' });

            CONFIG.printButtons.forEach(function(item) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.title = item.title + ' (заказ № ' + orderId + ')';
                btn.textContent = item.text;
                Object.assign(btn.style, {
                    flex: '1', minWidth: '0', padding: '2px 1px', fontSize: '9.5px', lineHeight: '1.2',
                    letterSpacing: '-0.5px', background: item.bg, color: '#fff', border: 'none',
                    borderRadius: '3px', cursor: 'pointer', fontWeight: 'bold'
                });
                btn.addEventListener('click', function(e) {
                    e.preventDefault(); e.stopPropagation();
                    const key = requestPrintApiKey(false);
                    if (!key) return;
                    const targetUrl = CONFIG.printApiUrl + '?key=' + encodeURIComponent(key) +
                        '&order_id=' + encodeURIComponent(orderId) + item.query;
                    window.open(targetUrl, '_blank');
                });
                group.appendChild(btn);
            });

            const settingsBtn = document.createElement('button');
            settingsBtn.type = 'button';
            settingsBtn.title = 'Настроить API-ключ печати';
            settingsBtn.textContent = '⚙';
            Object.assign(settingsBtn.style, {
                flex: '0 0 auto', minWidth: '18px', padding: '2px 3px', fontSize: '10px', lineHeight: '1.2',
                background: '#6c757d', color: '#fff', border: 'none', borderRadius: '3px', cursor: 'pointer', fontWeight: 'bold'
            });
            settingsBtn.addEventListener('click', function(e) {
                e.preventDefault(); e.stopPropagation();
                const key = requestPrintApiKey(true);
                if (key) showCopiedToast(settingsBtn, 'Ключ сохранён');
            });
            group.appendChild(settingsBtn);
            (box.querySelector('div') || box).appendChild(group);
        });
    }

    // ==================== 4. МОДУЛЬ ОПЛАТ, КОЛИЧЕСТВ И ВЫДАЧИ (v4.5) ====================

    const parseMoney = (s) => Number(String(s ?? '').replace(/[\s\u00A0]/g, '').replace(',', '.')) || 0;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    function getCsrfToken() {
        return document.querySelector('meta[name="csrf-token"]')?.content || '';
    }

    function getCardCustomerId(card, head) {
        return head.querySelector('button[data-href*="/customers/"]')?.dataset.href.match(/\/customers\/(\d+)/)?.[1]
            || head.querySelector('input[name="bill[customer_id]"]')?.value
            || card.querySelector('[data-oi-customer-id]')?.dataset.oiCustomerId
            || card.querySelector('input[name="bill[customer_id]"]')?.value
            || null;
    }

    function makeStamp(d = new Date()) {
        const p = (n) => String(n).padStart(2, '0');
        return p(d.getDate()) + '.' + p(d.getMonth() + 1) + '.' + d.getFullYear() +
            ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    }

    function localDatetimeNow() {
        const now = new Date();
        return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }

    // --- Журнал оплат в localStorage (переживает перезагрузку) ---
    function readHistory() {
        try { return JSON.parse(localStorage.getItem(CONFIG.historyStorageKey || 'abPayHistoryV1') || '[]'); } catch (e) { return []; }
    }
    function writeHistory(list) {
        try { localStorage.setItem(CONFIG.historyStorageKey || 'abPayHistoryV1', JSON.stringify(list.slice(-250))); } catch (e) {}
    }
    function pushHistory(entry) {
        const list = readHistory();
        const id = 'h' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        list.push({ id, t: Date.now(), ...entry });
        writeHistory(list);
        return id;
    }
    function patchHistory(id, patch) {
        const list = readHistory();
        const idx = list.findIndex((x) => x.id === id);
        if (idx >= 0) { Object.assign(list[idx], patch); writeHistory(list); }
    }

    // --- Баланс и сумма заказа ---
    async function getOrderSum(card, orderId) {
        const scope = document.querySelectorAll('.ma-orders__order-item[data-order-id="' + CSS.escape(orderId) + '"]');
        for (const c of scope) {
            const caps = c.querySelectorAll('.order-id [data-caption]');
            for (const el of caps) {
                const v = el.dataset.caption || '';
                if (v.startsWith('Заказ не оплачен (') || v.startsWith('Заказ оплачен (')) {
                    const m = v.match(/\(([\d.]+)\)/);
                    if (m) return Number(m[1]);
                }
            }
        }
        const r = await fetch('/order_items?search[order_id_eq]=' + encodeURIComponent(orderId) + '&show_archive=1', { credentials: 'same-origin' });
        if (!r.ok) throw new Error('Сумма заказа HTTP ' + r.status);
        const d = new DOMParser().parseFromString(await r.text(), 'text/html');
        let total = 0;
        d.querySelectorAll('.ma-orders__order-item[data-order-id]').forEach((c) => {
            if (String(c.dataset.orderId) !== String(orderId)) return;
            total += parseMoney(c.querySelector('.subitem-sum .sum-column .customer-cost')?.textContent);
        });
        return total;
    }

    async function fetchClientBalanceText(cid) {
        const r = await fetch('/customers/' + encodeURIComponent(cid) + '/balances', { credentials: 'same-origin' });
        if (!r.ok) throw new Error('Баланс HTTP ' + r.status);
        const d = new DOMParser().parseFromString(await r.text(), 'text/html');
        const src = d.querySelector('#balance-customer-sum');
        if (!src) throw new Error('Элемент баланса не найден');
        return src.textContent.trim();
    }

    function applyBalanceTextToCards(cid, txt) {
        const val = parseMoney(txt);
        const cls = 'text-nowrap ' + (val < 0 ? 'typ-danger' : 'typ-green');
        document.querySelectorAll('.ma-orders__order-item').forEach((card) => {
            const h = card.querySelector('.ma-orders__order-item__head');
            if (!h || getCardCustomerId(card, h) !== String(cid)) return;
            const el = card.querySelector('.balance-data-val');
            if (!el || el.textContent.trim() === txt) return;
            const span = document.createElement('span');
            span.className = cls;
            span.textContent = txt + ' ';
            el.replaceChildren(span);
            el.closest('dl')?.setAttribute('data-caption', 'Баланс: ' + txt + ' ');
        });
    }

    async function refreshClientBalance(cid) {
        const txt = await fetchClientBalanceText(cid);
        applyBalanceTextToCards(cid, txt);
        return txt;
    }

    // --- Платежи / удаление записей баланса ---
    async function postBalancePayment(cid, sum, description) {
        const csrf = getCsrfToken();
        const fd = new FormData();
        [
            ['utf8', '✓'], ['authenticity_token', csrf], ['balance[description]', description],
            ['balance[sum]', Number(sum).toFixed(2)], ['balance[edit_by_hand]', 'true'],
            ['balance[income_type]', CONFIG.paymentIncomeType], ['balance[created_at]', localDatetimeNow()], ['commit', 'Создать']
        ].forEach(([k, v]) => fd.append(k, v));

        const r = await fetch('/customers/' + encodeURIComponent(cid) + '/balances', {
            method: 'POST', credentials: 'same-origin',
            headers: { 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'text/javascript, */*; q=0.01' },
            body: fd
        });
        if (!r.ok) {
            const t = await r.text().catch(() => '');
            throw new Error('Оплата HTTP ' + r.status + (t ? ': ' + t.slice(0, 160) : ''));
        }
    }

    async function deleteBalanceRecord(cid, balanceId, expectedCid) {
        if (expectedCid !== undefined && String(cid) !== String(expectedCid)) {
            throw new Error('Запрещено: попытка удаления записи другого клиента');
        }
        const csrf = getCsrfToken();
        const r = await fetch('/customers/' + encodeURIComponent(cid) + '/balances/' + encodeURIComponent(balanceId), {
            method: 'DELETE', credentials: 'same-origin',
            headers: { 'X-CSRF-Token': csrf, 'X-Requested-With': 'XMLHttpRequest', 'Accept': '*/*' }
        });
        if (!r.ok && r.status !== 404) throw new Error('Удаление HTTP ' + r.status);
    }

    async function findCreatedBalanceId(cid, description) {
        for (let attempt = 0; attempt < 3; attempt++) {
            const r = await fetch('/customers/' + encodeURIComponent(cid) + '/balances', { credentials: 'same-origin' });
            if (r.ok) {
                const d = new DOMParser().parseFromString(await r.text(), 'text/html');
                const rows = [...d.querySelectorAll('#balances-table .pseudo-table__row')];
                const row = rows.find((row) => [...row.querySelectorAll('span')]
                    .some((s) => s.children.length === 0 && s.textContent.trim() === description));
                if (row?.id) return row.id.replace('balance_', '');
            }
            await sleep(400);
        }
        return null;
    }

    // --- UI-хелперы ---
    function askPayChoice(title, lines, options) {
        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            Object.assign(overlay.style, {
                position: 'fixed', inset: '0', background: 'rgba(0,0,0,0.35)',
                zIndex: '100001', display: 'flex', alignItems: 'center', justifyContent: 'center'
            });
            const box = document.createElement('div');
            Object.assign(box.style, {
                background: '#fff', color: '#222', borderRadius: '8px', padding: '16px',
                maxWidth: '480px', width: '90%', boxShadow: '0 8px 30px rgba(0,0,0,0.25)', fontSize: '13px', lineHeight: '1.4'
            });
            const h = document.createElement('div');
            h.textContent = title;
            Object.assign(h.style, { fontWeight: 'bold', fontSize: '15px', marginBottom: '8px' });
            box.append(h);
            lines.forEach((t) => { const p = document.createElement('div'); p.textContent = t; p.style.marginBottom = '4px'; box.append(p); });
            const btnRow = document.createElement('div');
            Object.assign(btnRow.style, { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '14px', justifyContent: 'flex-end' });

            const done = (val) => { document.removeEventListener('keydown', onKey); overlay.remove(); resolve(val); };
            const onKey = (e) => { if (e.key === 'Escape') done(null); };
            document.addEventListener('keydown', onKey);

            options.forEach((o) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.textContent = o.label;
                b.disabled = !!o.disabled;
                Object.assign(b.style, {
                    padding: '6px 10px', border: 'none', borderRadius: '4px', cursor: o.disabled ? 'default' : 'pointer',
                    background: o.bg || '#2b579a', color: '#fff', opacity: o.disabled ? '0.45' : '1', fontSize: '12px'
                });
                b.addEventListener('click', () => done(o.value));
                btnRow.append(b);
            });
            box.append(btnRow);
            overlay.append(box);
            overlay.addEventListener('click', (e) => { if (e.target === overlay) done(null); });
            document.body.append(overlay);
        });
    }

    function setGroupBusy(group, busy) {
        group.querySelectorAll('button').forEach((b) => { b.disabled = busy; b.style.opacity = busy ? '0.6' : '1'; });
    }

    async function executePayment({ cid, orderId, type, sum, makeDesc }) {
        const beforeText = await fetchClientBalanceText(cid);
        const beforeBalance = parseMoney(beforeText);
        const roundedSum = Math.round(Number(sum) * 100) / 100;
        const description = makeDesc(makeStamp());
        try {
            const started = Date.now();
            await postBalancePayment(cid, roundedSum, description);
            const balanceId = await findCreatedBalanceId(cid, description);
            const afterText = await refreshClientBalance(cid);
            const afterBalance = parseMoney(afterText);
            pushHistory({
                cid: String(cid), orderId: String(orderId || ''), type, sum: roundedSum,
                description, balanceId, beforeBalance, afterBalance,
                balanceTextBefore: beforeText, balanceTextAfter: afterText,
                ok: true, undone: false, t: started, finishedAt: Date.now()
            });
            return { sum: roundedSum, balanceId, afterBalance, beforeBalance };
        } catch (err) {
            const msg = err?.message || String(err);
            let afterText = beforeText;
            try { afterText = await fetchClientBalanceText(cid); applyBalanceTextToCards(cid, afterText); } catch (e) {}
            pushHistory({
                cid: String(cid), orderId: String(orderId || ''), type,
                sum: roundedSum, description, balanceId: null,
                beforeBalance, afterBalance: parseMoney(afterText),
                ok: false, error: msg, t: Date.now()
            });
            throw err;
        }
    }

    function getCustomerName(head, card) {
        const raw = head.querySelector('.ma-customer__container__trigger')?.textContent ||
                    card.querySelector('.ma-customer__container__trigger')?.textContent || '';
        return raw.replace(/#+/g, '').replace(/\s+/g, ' ').trim();
    }

    function promptSignedSum(defaultVal) {
        const v = prompt('Введите сумму: больше 0 — оплата, меньше 0 (напр. -50) — ВОЗВРАТ:', defaultVal ?? '');
        if (v === null) return null;
        const sum = parseMoney(v);
        if (!isFinite(sum) || Math.abs(sum) < 0.005) {
            alert('Сумма не должна быть равна нулю (используйте точку: -50.25)');
            return null;
        }
        return Math.round(sum * 100) / 100;
    }

    function buildPaymentConfirm(sum, cid, customerName, orderId, warnLine) {
        if (sum < 0) {
            return 'Подтвердите возврат ' + Math.abs(sum).toFixed(2) + ' руб ' + customerName + ' ' + cid +
                '\n(из заказа № ' + orderId + ', в баланс будет записано ' + sum.toFixed(2) + ' ₽)' + (warnLine || '');
        }
        return 'Внести оплату ' + sum.toFixed(2) + ' ₽ клиенту ' + customerName + ' (ID ' + cid + ')' +
            (orderId ? ' по заказу № ' + orderId : '') + (warnLine || '');
    }

    async function resolveOrderPayment(cid, orderId, orderSum) {
        const freshText = await fetchClientBalanceText(cid);
        const balance = parseMoney(freshText);
        const debt = Math.max(0, Math.round(-balance * 100) / 100);
        const balanceOk = balance < -0.004 && debt + 0.005 >= orderSum;

        if (balanceOk) return { mode: 'sum', sum: orderSum };

        const choice = await askPayChoice('Баланс не покрывает заказ', [
            'Клиент ID ' + cid + ', заказ № ' + orderId + ' на ' + orderSum.toFixed(2) + ' ₽.',
            'Текущий баланс (только что проверен): ' + freshText + ' ₽.',
            balance >= -0.004 ? 'Баланс клиента не отрицательный — долга нет.' : 'Долг по балансу (' + debt.toFixed(2) + ' ₽) меньше суммы заказа (' + orderSum.toFixed(2) + ' ₽).'
        ], [
            { value: 'cancel', label: 'Отменить', bg: '#6c757d' },
            { value: 'debt', label: 'Закрыть долг до нуля (' + debt.toFixed(2) + ' ₽)', bg: '#1e7e34', disabled: !(debt > 0) },
            { value: 'custom', label: 'Внести произвольную сумму', bg: '#2b579a' }
        ]);
        if (!choice || choice === 'cancel') return { mode: 'abort' };
        if (choice === 'debt') return { mode: 'sum', sum: debt };
        const s = promptSignedSum(orderSum.toFixed(2));
        return s === null ? { mode: 'abort' } : { mode: 'custom', sum: s };
    }

    // ==================== ПОЗИЦИИ, КОЛИЧЕСТВА И МАССОВЫЙ СТАТУС ====================
    const EXCLUDE_QTY_STATUS_IDS = [9, 10, 11]; // Отказ поставки, Отказ покупателя, Возврат

    function getEligibleOrderItemIds(orderId) {
        const excl = (CONFIG.excludeStatusIds || EXCLUDE_QTY_STATUS_IDS).map(Number);
        const sel = '.ma-orders__order-item[data-order-id="' + CSS.escape(String(orderId)) + '"]';
        return [...new Set([...document.querySelectorAll(sel)].filter((c) => {
            const st = Number(c.querySelector('.order-status-dropdown')?.dataset.currentStatusId || 0);
            return !excl.includes(st);
        }).map((c) => c.id.replace('order-item-tr-', '')).filter(Boolean))];
    }

    // Получает ВСЕ неархивные позиции заказа с сервера (не только видимые в DOM)
    async function getServerEligibleOrderItemIds(orderId) {
        const excl = (CONFIG.excludeStatusIds || EXCLUDE_QTY_STATUS_IDS).map(Number);
        const url = location.origin + '/order_items?search[order_id_eq]=' + encodeURIComponent(orderId);

        const r = await fetch(url, { credentials: 'same-origin' });
        if (!r.ok) throw new Error('Загрузка состава заказа HTTP ' + r.status);

        const d = new DOMParser().parseFromString(await r.text(), 'text/html');
        const sel = '.ma-orders__order-item[data-order-id="' + CSS.escape(String(orderId)) + '"]';
        const ids = [...d.querySelectorAll(sel)].filter((c) => {
            const st = Number(c.querySelector('.order-status-dropdown')?.dataset.currentStatusId || 0);
            return !excl.includes(st);
        }).map((c) => c.id.replace('order-item-tr-', '')).filter(Boolean);

        return [...new Set(ids)];
    }

    // Точный поиск строки с количествами (НЕ строка срока доставки). Меняет только позиции, которые есть в DOM на экране.
    function syncQtyDomForOrder(orderId, verifiedMap) {
        let touched = 0;
        const sel = '.ma-orders__order-item[data-order-id="' + CSS.escape(String(orderId)) + '"]';
        document.querySelectorAll(sel).forEach((card) => {
            const itemId = card.id.replace('order-item-tr-', '');
            const p = [...card.querySelectorAll('.subitem-sum p')].find((x) => x.querySelector('[data-caption="Подтверждено"]'));
            if (!p) return;
            const ord = verifiedMap && verifiedMap[itemId] !== undefined
                ? Number(verifiedMap[itemId])
                : Number(p.querySelector('[data-caption="Количество заказано"]')?.textContent.trim());
            if (!(ord >= 0)) return;
            ['Подтверждено', 'Подтверждено накладной', 'Количество пришло'].forEach((cap) => {
                const el = p.querySelector('[data-caption="' + cap + '"]');
                if (el) el.textContent = String(ord);
            });
            touched++;
        });
        return touched;
    }

    function qtyFormToFormData(f) {
        const fd = new FormData();
        [...f.elements].forEach((el) => {
            if (!el.name) return;
            const t = (el.type || '').toLowerCase();
            if (t === 'checkbox' || t === 'radio') {
                if (el.checked) fd.append(el.name, el.value || 'on');
            } else if (el.tagName === 'SELECT' && el.multiple) {
                [...el.selectedOptions].forEach((o) => fd.append(el.name, o.value));
            } else fd.append(el.name, el.value);
        });
        return fd;
    }

    // Пишет ТОЛЬКО qnt_confirmed, qnt_accept, qnt_income из order_item[qnt]. qnt и qnt_ordered НЕ меняет.
    async function fillOrderQuantitiesTm(orderId, itemIds) {
        const ids = (itemIds && itemIds.length) ? itemIds : getEligibleOrderItemIds(orderId);
        const csrf = getCsrfToken();
        const verified = {};
        let okCount = 0;

        for (const itemId of ids) {
            try {
                const r = await fetch('/order_items/' + encodeURIComponent(itemId) + '/edit?fancybox=true', { credentials: 'same-origin' });
                const f = new DOMParser().parseFromString(await r.text(), 'text/html').forms[0];
                if (!f) throw new Error('форма не найдена');
                const ordered = Number(f.elements.namedItem('order_item[qnt]')?.value || 0);
                const fd = qtyFormToFormData(f);
                ['qnt_confirmed', 'qnt_accept', 'qnt_income'].forEach((k) => fd.set('order_item[' + k + ']', String(ordered)));
                fd.set('_method', 'patch');
                fd.set('authenticity_token', csrf);

                await fetch('/order_items/' + encodeURIComponent(itemId), {
                    method: 'POST', credentials: 'same-origin', body: fd, redirect: 'manual',
                    headers: { 'X-CSRF-Token': csrf }
                });

                // Факт-проверка чтением формы с сервера
                const rc = await fetch('/order_items/' + encodeURIComponent(itemId) + '/edit?fancybox=true', { credentials: 'same-origin' });
                const fc = new DOMParser().parseFromString(await rc.text(), 'text/html').forms[0];
                const gotC = Number(fc?.elements.namedItem('order_item[qnt_confirmed]')?.value);
                const gotI = Number(fc?.elements.namedItem('order_item[qnt_income]')?.value);
                if (gotC === ordered && gotI === ordered) {
                    okCount++;
                    verified[itemId] = ordered;
                }
            } catch (e) { console.error('[TM fill qty]', itemId, e); }
        }

        // Обновляем DOM только ПОСЛЕ завершения всех запросов (+ контрольный проход через 0.8 с)
        if (Object.keys(verified).length) {
            syncQtyDomForOrder(orderId, verified);
            setTimeout(() => syncQtyDomForOrder(orderId, verified), 800);
        }
        return { total: ids.length, ok: okCount, failed: ids.length - okCount };
    }

    // Проверенная массовая смена статуса (один запрос, order_item_ids через пробел, отказные не передаются)
    async function changeOrderStatusTm(orderId, statusId, itemIds) {
        const ids = (itemIds && itemIds.length) ? itemIds : getEligibleOrderItemIds(orderId);
        if (!ids.length) throw new Error('Нет подходящих позиций для смены статуса (отказные исключены)');

        const u = '/order_items/change_status?lazy_menu=1&order_item_ids=' + encodeURIComponent(ids.join(' ')) +
            '&return_order_item_url=' + encodeURIComponent(location.pathname + location.search) +
            '&status_id=' + encodeURIComponent(statusId);
        const r = await fetch(u, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'X-CSRF-Token': getCsrfToken(), 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json, text/javascript, */*' }
        });
        const txt = await r.text();
        if (!r.ok || /data-status-change-error/.test(txt)) throw new Error('Статус не изменён (HTTP ' + r.status + ')');

        const opt = document.querySelector('#status_id option[value="' + CSS.escape(String(statusId)) + '"]');
        const color = opt?.dataset.color || '#b2b2b2';
        const label = (opt?.textContent || 'Выдано').trim();
        document.querySelectorAll('.ma-orders__order-item').forEach((c) => {
            if (!ids.includes(c.id.replace('order-item-tr-', ''))) return;
            const dd = c.querySelector('.order-status-dropdown');
            if (!dd) return;
            dd.dataset.currentStatusId = String(statusId);
            const b = dd.querySelector('button');
            if (b) {
                b.style.backgroundColor = color;
                b.style.borderColor = color;
                b.style.color = '#000000';
                if (b.firstChild?.nodeType === 3) b.firstChild.nodeValue = label + ' ';
                else b.prepend(document.createTextNode(label + ' '));
            }
        });
        return ids;
    }

    // Автозапуск количеств при ШТАТНОЙ ручной смене статуса в «Готов к выдаче» (id 7)
    (function initAutoFillOnReadyStatus() {
        if (!CONFIG.autoFillQuantitiesOnReadyStatus || window.__abAutoQtyHooked) return;
        window.__abAutoQtyHooked = true;
        let lastKey = '';

        const onLink = (href) => {
            try {
                if (!href || !href.includes('/order_items/change_status')) return;
                const u = new URL(href, location.origin);
                const st = u.searchParams.get('status_id') || '';
                const readyId = String(CONFIG.readyForPickupStatusId || 7);
                if (st !== readyId) return;
                const rawIds = (u.searchParams.get('order_item_ids') || '').split(/[\s,]+/).filter(Boolean);
                if (!rawIds.length) return;
                const key = rawIds.join(',') + ':' + st + ':' + Math.floor(Date.now() / 4000);
                if (key === lastKey) return;
                lastKey = key;

                setTimeout(async () => {
                    const seenOrders = new Set();
                    for (const itemId of rawIds) {
                        const card = document.getElementById('order-item-tr-' + CSS.escape(itemId));
                        const oid = card?.dataset.orderId;
                        if (!oid || seenOrders.has(String(oid))) continue;
                        seenOrders.add(String(oid));
                        const ids = getEligibleOrderItemIds(oid);
                        if (ids.length) {
                            try { await fillOrderQuantitiesTm(oid, ids); } catch (e) { console.error('[TM auto qty]', e); }
                        }
                    }
                }, 1000); // штатный скрипт успевает заменить карточку после своего запроса
            } catch (e) {}
        };

        if (window.jQuery) {
            window.jQuery(document).on('ajax:complete', '[data-status="true"]', function() {
                onLink(this.getAttribute('href'));
            });
        }
        document.addEventListener('ajax:complete', (e) => {
            const link = e.target?.closest?.('a[href*="change_status"]') || e.target;
            onLink(link?.getAttribute?.('href') || '');
        }, true);
    })();

    // ==================== ОБРАБОТЧИКИ КНОПОК ОПЛАТЫ/ВЫДАЧИ ====================
    async function handlePaymentAction(group, btn, kind) {
        const card = btn.closest('.ma-orders__order-item');
        const head = card?.querySelector('.ma-orders__order-item__head') || group.closest('.ma-orders__order-item__head');
        if (!card || !head) return;

        const orderId = card.dataset.orderId || extractOrderId(head.querySelector('.order-id') || head);
        const cid = getCardCustomerId(card, head);
        if (!cid) { alert('Не удалось определить ID клиента'); return; }
        const customerName = getCustomerName(head, card);

        setGroupBusy(group, true);
        try {
            if (kind === 'paid_issued') {
                const eligibleIds = await getServerEligibleOrderItemIds(orderId);
                const totalIds = [...new Set([...document.querySelectorAll('.ma-orders__order-item[data-order-id="' + CSS.escape(orderId) + '"]')].map((c) => c.id.replace('order-item-tr-', '')))].length;
                if (!eligibleIds.length) { showCopiedToast(btn, 'Все позиции в отказах — пропуск'); return; }

                const orderSum = await getOrderSum(card, orderId);
                if (!(orderSum > 0)) { showCopiedToast(btn, 'Сумма заказа = 0'); return; }

                const history = readHistory();
                const prev = [...history].reverse().find((h) => h.ok && !h.undone &&
                    String(h.cid) === String(cid) && String(h.orderId) === String(orderId) && h.type === 'order');
                if (prev && Date.now() - prev.t < CONFIG.repeatPayCooldownMs) {
                    const sec = Math.ceil((CONFIG.repeatPayCooldownMs - (Date.now() - prev.t)) / 1000);
                    alert('Повторная оплата по заказу №' + orderId + ' заблокирована таймаутом. Повтор через ' + sec + ' сек.');
                    return;
                }

                const resolved = await resolveOrderPayment(cid, orderId, orderSum);
                if (resolved.mode === 'abort') return;
                if (resolved.sum <= 0) { alert('Кнопка «оплачен и выдан» работает только на положительную оплату. Возвраты — через «внести сумму».'); return; }

                const skipInfo = (totalIds > eligibleIds.length)
                    ? '\nОтказные позиции (9/10/11) будут ПРОПУЩЕНЫ: ' + (totalIds - eligibleIds.length) + ' шт.'
                    : '';
                if (!confirm('Цепочка «оплачен и выдан» для заказа №' + orderId + ':\n' +
                    '1) внести оплату ' + resolved.sum.toFixed(2) + ' ₽ клиенту ' + customerName + ' (ID ' + cid + ')\n' +
                    '2) проставить количества у позиций: ' + eligibleIds.length + ' шт.\n' +
                    '3) перевести в «Выдано» эти позиции одним запросом' + skipInfo)) return;

                await executePayment({
                    cid, orderId, type: 'order', sum: resolved.sum,
                    makeDesc: (stamp) => 'Оплата по заказу № ' + orderId + ' ' + stamp
                });
                showCopiedToast(btn, 'Оплата прошла, выдача…');
                try {
                    const qtyRes = await fillOrderQuantitiesTm(orderId, eligibleIds);
                    if (qtyRes.ok !== qtyRes.total) throw new Error('Количества заполнены не полностью (' + qtyRes.ok + '/' + qtyRes.total + ') — статус в «Выдано» не менял');
                    await changeOrderStatusTm(orderId, CONFIG.issuedStatusId || 8, eligibleIds);
                } catch (stepErr) {
                    throw new Error(stepErr.message + '\n(Оплата уже проведена и в журнале — при необходимости отмените её кнопкой ↩)');
                }
                showCopiedToast(btn, 'Оплачен и выдан ✓');

            } else if (kind === 'order') {
                const history = readHistory();
                const prev = [...history].reverse().find((h) => h.ok && !h.undone &&
                    String(h.cid) === String(cid) && String(h.orderId) === String(orderId) && h.type === 'order');
                if (prev && Date.now() - prev.t < CONFIG.repeatPayCooldownMs) {
                    const sec = Math.ceil((CONFIG.repeatPayCooldownMs - (Date.now() - prev.t)) / 1000);
                    alert('Повтор по заказу №' + orderId + ' (' + customerName + ') заблокирован таймаутом.\nУже оплачено ' +
                        Number(prev.sum).toFixed(2) + ' ₽ в ' + new Date(prev.t).toLocaleTimeString() + '.\nПовтор через ' + sec + ' сек.');
                    showCopiedToast(btn, 'Повтор заблокирован');
                    return;
                }

                const orderSum = await getOrderSum(card, orderId);
                if (!(orderSum > 0)) { showCopiedToast(btn, 'Сумма заказа = 0'); return; }

                const resolved = await resolveOrderPayment(cid, orderId, orderSum);
                if (resolved.mode === 'abort') return;

                const warnLine = prev ? '\nВНИМАНИЕ: по заказу №' + orderId + ' уже есть оплата ' + Number(prev.sum).toFixed(2) +
                    ' ₽ (' + new Date(prev.t).toLocaleString() + ')!' : '';
                if (!confirm(buildPaymentConfirm(resolved.sum, cid, customerName, orderId, warnLine))) return;

                const isExactOrder = resolved.mode === 'sum' && resolved.sum === orderSum;
                const makeDesc = (stamp) => resolved.sum < 0
                    ? 'Возврат (заказ № ' + orderId + ') ' + stamp
                    : (isExactOrder ? 'Оплата по заказу № ' + orderId + ' ' + stamp : 'Оплата по заказу № ' + orderId + ' частично/другое ' + stamp);

                await executePayment({
                    cid, orderId, type: resolved.sum < 0 ? 'refund' : (isExactOrder ? 'order' : 'custom'),
                    sum: resolved.sum, makeDesc
                });
                showCopiedToast(btn, resolved.sum < 0 ? ('Возврат ' + Math.abs(resolved.sum).toFixed(2)) : ('Внесено ' + resolved.sum.toFixed(2) + ' ₽'));

            } else if (kind === 'custom') {
                const sum = promptSignedSum('');
                if (sum === null) return;
                if (!confirm(buildPaymentConfirm(sum, cid, customerName, orderId))) return;
                await executePayment({
                    cid, orderId, type: sum < 0 ? 'refund' : 'custom', sum,
                    makeDesc: (stamp) => sum < 0 ? ('Возврат (заказ № ' + orderId + ') ' + stamp) : ('Внесение оплаты (скрипт) ' + stamp)
                });
                showCopiedToast(btn, sum < 0 ? ('Возврат ' + Math.abs(sum).toFixed(2)) : ('Внесено ' + sum.toFixed(2) + ' ₽'));

            } else if (kind === 'debt') {
                const freshText = await refreshClientBalance(cid);
                const balance = parseMoney(freshText);
                const debt = Math.max(0, Math.round(-balance * 100) / 100);
                if (debt <= 0) {
                    const choice = await askPayChoice('Баланс клиента не отрицательный', [
                        'Клиент ' + customerName + ' (ID ' + cid + '), свежий баланс: ' + freshText + ' ₽.'
                    ], [
                        { value: 'cancel', label: 'Отменить', bg: '#6c757d' },
                        { value: 'custom', label: 'Внести произвольную сумму (можно <0)', bg: '#2b579a' }
                    ]);
                    if (choice !== 'custom') return;
                    const sum = promptSignedSum('');
                    if (sum === null) return;
                    if (!confirm(buildPaymentConfirm(sum, cid, customerName, orderId))) return;
                    await executePayment({
                        cid, orderId, type: sum < 0 ? 'refund' : 'custom', sum,
                        makeDesc: (s) => sum < 0 ? ('Возврат (заказ № ' + orderId + ') ' + s) : ('Внесение оплаты (скрипт) ' + s)
                    });
                    showCopiedToast(btn, sum < 0 ? 'Возврат проведён' : 'Оплата внесена');
                    return;
                }
                if (!confirm('Закрыть долг клиента до нуля: ' + debt.toFixed(2) + ' ₽ ' + customerName + ' ' + cid + '?')) return;
                await executePayment({
                    cid, orderId, type: 'debt', sum: debt,
                    makeDesc: (s) => 'Погашение долга до нуля (скрипт) ' + s
                });
                showCopiedToast(btn, 'Долг закрыт');

            } else if (kind === 'undo') {
                const item = [...readHistory()].reverse().find((h) => h.ok && !h.undone && String(h.cid) === String(cid));
                if (!item) { showCopiedToast(btn, 'Нет оплат этого клиента в журнале'); return; }
                if (String(item.cid) !== String(cid)) { alert('Несовпадение клиента — отмена заблокирована'); return; }

                if (!confirm('Отменить последнюю операцию этого клиента?\nКлиент: ' + customerName + ' (ID ' + cid + ')' +
                    '\nИз заказа № ' + (item.orderId || orderId) +
                    '\nДата: ' + new Date(item.t).toLocaleString() +
                    '\nСумма: ' + Number(item.sum).toFixed(2) + ' ₽' +
                    '\nОписание: ' + item.description)) return;

                let bid = item.balanceId;
                if (!bid) bid = await findCreatedBalanceId(item.cid, item.description);
                if (!bid) {
                    await refreshClientBalance(cid);
                    alert('Запись с описанием «' + item.description + '» не найдена на странице баланса этого клиента.\nОна НЕ помечена отменённой. Проверьте, не удалена ли она уже.');
                    return;
                }
                await deleteBalanceRecord(item.cid, bid, cid);
                const afterText = await fetchClientBalanceText(cid);
                applyBalanceTextToCards(cid, afterText);
                patchHistory(item.id, { undone: true, undoneAt: Date.now(), undoBalanceAfter: parseMoney(afterText), resolvedBalanceId: bid });
                showCopiedToast(btn, 'Операция отменена');
            }
        } catch (err) {
            console.error('[TM Pay]', err);
            alert('Ошибка операции: ' + (err?.message || err));
            showCopiedToast(btn, 'Ошибка (см. журнал)');
        } finally {
            setGroupBusy(group, false);
        }
    }

    function injectPaymentButtons() {
        document.querySelectorAll('.ma-orders__order-item[data-order-id]').forEach((card) => {
            const head = card.querySelector(':scope > .ma-orders__order-item__head') || card.querySelector('.ma-orders__order-item__head');
            const important = head?.querySelector('.order-info-customer .ma-customer__important');
            if (!important || important.querySelector('.tm-pay-group')) return;

            const group = document.createElement('span');
            group.className = 'tm-pay-group';
            Object.assign(group.style, { display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', gap: '4px', marginLeft: '10px' });

            CONFIG.paymentButtons.forEach((item) => {
                const b = document.createElement('button');
                b.type = 'button';
                b.textContent = item.text;
                b.title = item.title;
                Object.assign(b.style, {
                    padding: '2px 6px', fontSize: '11px', lineHeight: '1.3', border: 'none',
                    borderRadius: '3px', background: item.bg, color: '#fff', cursor: 'pointer'
                });
                b.addEventListener('click', (e) => {
                    e.preventDefault(); e.stopPropagation();
                    handlePaymentAction(group, b, item.kind);
                });
                group.append(b);
            });

            const undoBtn = document.createElement('button');
            undoBtn.type = 'button';
            undoBtn.textContent = '↩';
            undoBtn.title = 'Отменить последнюю оплату/возврат скрипта ЭТОГО клиента (из журнала, работает после перезагрузки)';
            Object.assign(undoBtn.style, {
                padding: '2px 5px', fontSize: '11px', lineHeight: '1.3', border: 'none',
                borderRadius: '3px', background: '#6c757d', color: '#fff', cursor: 'pointer'
            });
            undoBtn.addEventListener('click', (e) => {
                e.preventDefault(); e.stopPropagation();
                handlePaymentAction(group, undoBtn, 'undo');
            });
            group.append(undoBtn);
            important.append(group);
        });
    }


// ==================== Ширина блока кнопок печати ====================
(function fixPrintButtonsWidth() {
    const STYLE_ID = 'ab-print-width-style';

    if (!document.getElementById(STYLE_ID)) {
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
    .ab-order-id-grow {
        flex: 1 1 auto !important;
        width: auto !important;
        min-width: 115px !important;
    }
    .ab-print-group button[title^="Настроить API-ключ"] {
        display: none !important;
    }
`;

        document.head.appendChild(style);
    }

    function apply() {
        document.querySelectorAll('.ab-print-group').forEach(group => {
            const parent = group.parentElement;
            if (parent && !parent.classList.contains('ab-order-id-grow')) {
                parent.classList.add('ab-order-id-grow');
            }
        });
    }

    apply();

    new MutationObserver(apply).observe(document.body, {
        childList: true,
        subtree: true
    });
})();

    // ==================== 5. БЛОК ИСПОЛНЕНИЯ ====================

    function runAllModifications() {
        highlightPrepaymentOrders();
        fixPhoneLinks();
        enhancePhoneAndMessengers();
        injectPrintButtons();
        injectPaymentButtons();
    }

    function init() {
        runAllModifications();
        let debounceTimer = null;
        const observer = new MutationObserver((mutations) => {
            const hasAddedNodes = mutations.some((m) => m.addedNodes.length > 0);
            if (!hasAddedNodes) return;
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => runAllModifications(), CONFIG.ajaxRenderDelayMs);
        });
        observer.observe(document.body, { childList: true, subtree: true });
    }

    if (document.readyState === 'complete') {
        init();
    } else {
        window.addEventListener('load', init, { once: true });
    }
})();