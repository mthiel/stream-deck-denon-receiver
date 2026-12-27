/// <reference path="../../src/types/sdpi-components.d.ts" />

import { browseErrorMessage } from './browse-error.js';

const { streamDeckClient } = SDPIComponents;
let actionId;
let initialReceiver;
let heosRequestId = 0;
let heosSelectionPending = false;
let heosSelectionValid = false;
let heosSelection = null;
let pendingSelection = null;
const heosRequests = new Map();
let heosSelectButtons = [];
let heosBranches = [];
const connectionInfoPromise = streamDeckClient.getConnectionInfo().then(info => {
    initialReceiver = info.actionInfo.payload.settings?.uuid || '';
    return info;
});

function heosStatus(message) {
    document.getElementById('heosStatus').textContent = message;
}

function showHeosBrowseError(list, message, path) {
    if (message.startsWith('HEOS ')) {
        console.error('HEOS browsing failed:', message);
        message = browseErrorMessage({ message });
    }
    const error = document.createElement('div');
    error.className = 'heos-error';
    error.textContent = message;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Retry';
    retry.onclick = () => browseHeos(path, list);
    list.replaceChildren(error, retry);
}

function displayHeosName(name) {
    return name.replace(/(?:%[0-9a-f]{2})+/gi, escaped => {
        try { return decodeURIComponent(escaped); }
        catch { return escaped; }
    });
}

async function browseHeos(path = [], list = document.getElementById('heosItems')) {
    const requestId = ++heosRequestId;
    heosRequests.set(requestId, { path, list });
    list.textContent = 'Loading...';
    try {
        await streamDeckClient.send('sendToPlugin', { event: 'heosBrowse', requestId, path });
    } catch (error) {
        console.error('HEOS browse request failed:', error);
        if (heosRequests.delete(requestId)) showHeosBrowseError(list, 'Could not load music... Please try again.', path);
    }
}

function refreshHeos() {
    heosRequests.clear();
    heosSelectButtons = [];
    heosBranches = [];
    heosStatus('');
    browseHeos();
}

function sameHeosSelection(source, item) {
    if (!heosSelection || heosSelection.uuid !== initialReceiver) return false;
    const saved = heosSelection.item;
    if (!saved) return false;
    const identity = (source, item) => [String(item._sourceSid ?? source?.sid ?? ''), item._containerCid ?? null, item.cid ?? null, item.mid ?? null, item.type ?? null, item.cid == null && item.mid == null ? item.name : null];
    return JSON.stringify(identity(source, item)) === JSON.stringify(identity(heosSelection.source, saved));
}

function updateHeosSelectionButtons() {
    for (const { button, source, item } of heosSelectButtons) {
        const selected = sameHeosSelection(source, item);
        button.classList.toggle('heos-selected', selected);
        button.setAttribute('aria-pressed', String(selected));
    }
    for (const { label, path } of heosBranches) label.classList.toggle('heos-selected', isSavedHeosPath(path));
}

function isSavedHeosPath(path) {
    if (heosSelection?.uuid !== initialReceiver) return false;
    const saved = heosSelection.path;
    if (!Array.isArray(saved)) return path.length === 1 && String(path[0].source?.sid) === String(heosSelection.source?.sid);
    return path.length <= saved.length && path.every((level, index) =>
        String(level.source?.sid) === String(saved[index]?.source?.sid) &&
        String(level.container?.cid ?? '') === String(saved[index]?.container?.cid ?? ''));
}

function renderHeosItems(items, path, list) {
    list.replaceChildren();
    if (!items.length) {
        list.textContent = 'No items found.';
        return;
    }
    for (const item of items) {
        const row = document.createElement('div');
        const sourceLike = item.sid != null && item.cid == null;
        const browsable = path.length === 0 || sourceLike || item.container === 'yes';
        const selectable = item.type === 'station' || item.playable === 'yes';
        const source = path.length === 0 || sourceLike ? item : path[path.length - 1].source;
        const label = document.createElement('span');
        label.textContent = displayHeosName(item.name || 'Unnamed');
        if (browsable) {
            const branch = document.createElement('details');
            const summary = document.createElement('summary');
            summary.appendChild(label);
            const children = document.createElement('div');
            children.className = 'heos-children';
            let loaded = false;
            const load = () => {
                if (!branch.open || loaded) return;
                loaded = true;
                browseHeos([...path, { source, container: source === item ? null : item }], children);
            };
            branch.ontoggle = load;
            branch.appendChild(summary);
            branch.appendChild(children);
            row.appendChild(branch);
            const branchPath = [...path, { source, container: source === item ? null : item }];
            heosBranches.push({ label, path: branchPath });
            if (isSavedHeosPath(branchPath)) {
                branch.open = true;
                load();
            }
        } else {
            row.appendChild(label);
        }
        if (selectable && path.length) {
            label.classList.add('heos-selectable');
            label.setAttribute('role', 'button');
            label.setAttribute('tabindex', '0');
            label.onclick = async (event) => {
                event?.stopPropagation();
                if (heosSelectionPending) return;
                heosSelectionPending = true;
                heosSelectionValid = true;
                pendingSelection = { uuid: initialReceiver, source, item, path };
                updateHeosSelectionButtons();
                heosStatus('Saving selection...');
                try {
                    await streamDeckClient.send('sendToPlugin', { event: 'heosSelect', uuid: initialReceiver, source, item, path });
                } catch (error) {
                    heosSelectionPending = false;
                    pendingSelection = null;
                    heosStatus(`Selection failed: ${error.message || error}`);
                    updateHeosSelectionButtons();
                }
            };
            label.onkeydown = (event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    label.onclick(event);
                }
            };
            heosSelectButtons.push({ button: label, source, item });
        }
        list.appendChild(row);
    }
    updateHeosSelectionButtons();
}

streamDeckClient.sendToPropertyInspector.subscribe(({ payload }) => {
    if (actionId !== 'stream' || !payload) return;
    if (payload.event === 'heosBrowse' && heosRequests.has(payload.requestId)) {
        const { path, list } = heosRequests.get(payload.requestId);
        heosRequests.delete(payload.requestId);
        if (payload.error) showHeosBrowseError(list, payload.error, path);
        else renderHeosItems(Array.isArray(payload.items) ? payload.items : [], path, list);
    } else if (payload.event === 'heosSelected' && heosSelectionPending) {
        heosSelectionPending = false;
        if (!heosSelectionValid) { pendingSelection = null; updateHeosSelectionButtons(); return; }
        if (payload.error) heosStatus(`Selection failed: ${payload.error}`);
        else {
            heosSelection = pendingSelection;
            document.getElementById('heosSelected').textContent = displayHeosName(payload.name || 'Selected');
            heosStatus('Stream saved.');
        }
        pendingSelection = null;
        updateHeosSelectionButtons();
    }
});

/**
 * Inform the plugin that the user has selected a receiver. (Or unset the receiver)
 * @param {HTMLSelectElement} receiverSelect - The receiver select element.
 * @param {Event} event - The input event from the underlying select.
 */
async function handleUserChoseReceiver(receiverSelect, event) {
    const receiver = event.composedPath()[0].value;
    receiverSelect.disabled = true;
    try {
        const info = await connectionInfoPromise;
        const id = info.actionInfo.action.split('.').slice(-1)[0];
        if (id === 'stream' && receiver !== initialReceiver) {
            initialReceiver = receiver;
            heosRequests.clear();
            heosSelectButtons = [];
            heosBranches = [];
            heosSelectionValid = false;
            heosSelection = null;
            document.getElementById('heosSelected').textContent = 'None';
            document.getElementById('heosItems').replaceChildren();
            heosStatus('Receiver changed.');
        }
        await streamDeckClient.send('sendToPlugin', { event: 'userChoseReceiver' });
        if (id === 'stream') refreshHeos();
    } finally {
        receiverSelect.disabled = false;
    }
}

/**
 * Update the volume level item based on the selected volume action.
 * @param {HTMLSelectElement} volumeActionSelect - The volume action select element.
 */
function handleVolumeUIChange(volumeActionSelect) {
    /** @type {HTMLTextAreaElement | null} SDPI TextField Element */
    if (!volumeActionSelect) return;

    // Update sub-control(s) ui visibility
    setTimeout(() => {
        const volumeLevelItem = document.getElementById('volumeLevelItem');
        volumeLevelItem?.classList.toggle('hidden', volumeActionSelect.value !== "set");
    }, 1);
}

window.handleUserChoseReceiver = handleUserChoseReceiver;
window.handleVolumeUIChange = handleVolumeUIChange;

/**
 * Update the layout for the action based on the action ID.
 */
async function updateLayoutForAction() {
    const connectionInfo = await connectionInfoPromise;
    const controller = connectionInfo.actionInfo.payload.controller;
    actionId = connectionInfo.actionInfo.action.split(".").slice(-1)[0];

    // Reveal the appropriate action section based on the action ID.
    switch (actionId) {
        case "power":
            document.querySelector('.action-section.power')?.classList.remove('hidden');
            break;
        case "volume":
            if (controller === "Keypad") {
                document.querySelector('.action-section.volume')?.classList.remove('hidden');
                /** @type {HTMLSelectElement | null} */
                const volumeActionSelect = document.querySelector('sdpi-select[setting="volumeAction"]');
                if (volumeActionSelect) {
                    handleVolumeUIChange(volumeActionSelect);
                }
            }
            break;
        case "source":
            if (controller === "Keypad") {
                document.querySelector('.action-section.source')?.classList.remove('hidden');
            }
            break;
        case "dynvol":
            document.querySelector('.separator')?.classList.add('hidden');
            document.querySelector('.zone-item')?.classList.add('hidden');
            break;
        case "stream": {
            document.querySelector('.action-section.stream')?.classList.remove('hidden');
            document.querySelector('.zone-item')?.classList.add('hidden');
            const settings = connectionInfo.actionInfo.payload.settings || {};
            heosSelection = settings.heosSelection || null;
            document.getElementById('heosSelected').textContent = displayHeosName(settings.heosSelection?.uuid === settings.uuid ? settings.heosSelection?.item?.name || 'None' : 'None');
            document.getElementById('heosRefresh').onclick = refreshHeos;
            refreshHeos();
            break;
        }
    }
}

// Perform the necessary setup once the DOM is loaded.
document.addEventListener('DOMContentLoaded', () => {
    updateLayoutForAction();
});