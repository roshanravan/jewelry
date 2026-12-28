/**
 * Interactive Hallmark, Purity Stamp & Signed House Decoder Modal
 * Powered by MineralAtlas precious_metals_lab.json & jewelry_history.json extracts.
 */

import { escapeHtml } from './dossier.js';

export function createHallmarkDecoder({ modalEl, bodyEl, closeBtn, data, onSelect }) {
  let activeTab = 'stamps'; // 'stamps' | 'houses'
  let searchQuery = '';

  function getMergedHouses() {
    const legacy = Array.isArray(data.gemstones?.signedHouses) ? data.gemstones.signedHouses : [];
    const legacyByName = new Map(legacy.map((h) => [String(h.name || '').toLowerCase(), h]));
    const registry = Array.isArray(data.signedHouses?.houses) ? data.signedHouses.houses : [];

    if (!registry.length) return legacy;

    const merged = [];
    const seen = new Set();
    for (const h of registry) {
      if (!h?.name || h.slug === 'unsigned-custom') continue;
      const key = h.name.toLowerCase();
      seen.add(key);
      const match =
        legacyByName.get(key) ||
        (h.aliases || []).map((a) => legacyByName.get(String(a).toLowerCase())).find(Boolean);
      const aliasStr = Array.isArray(h.aliases) && h.aliases.length ? `Aliases: ${h.aliases.join(', ')}` : '';
      const subBits = [h.country, h.is_jeweler_watchmaker ? 'Jeweler-Watchmaker' : '', match?.activePeriod || ''].filter(Boolean);
      merged.push({
        name: h.name,
        activePeriod: subBits.join(' · '),
        hallmarkNotes: [match?.hallmarkNotes || '', h.note || '', aliasStr].filter(Boolean).join(' — ') || 'Auction-grade signed house.',
        aliases: h.aliases || [],
      });
    }
    for (const h of legacy) {
      if (!seen.has(String(h.name || '').toLowerCase())) {
        merged.push({ ...h, aliases: [] });
      }
    }
    return merged;
  }

  function render() {
    const q = searchQuery.trim().toLowerCase();
    const allHouses = getMergedHouses();
    const stamps = (data.gemstones.purityStamps || []).filter(
      (s) =>
        !q ||
        s.stamp.toLowerCase().includes(q) ||
        s.metal.toLowerCase().includes(q) ||
        s.note.toLowerCase().includes(q)
    );

    const houses = allHouses.filter(
      (h) =>
        !q ||
        h.name.toLowerCase().includes(q) ||
        (h.hallmarkNotes || '').toLowerCase().includes(q) ||
        (h.activePeriod || '').toLowerCase().includes(q) ||
        (h.aliases || []).some((a) => String(a).toLowerCase().includes(q))
    );

    bodyEl.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; gap:0.65rem; align-items:center; justify-content:space-between;">
        <div class="decoder-tabs" role="tablist">
          <button type="button" class="btn btn-sm ${activeTab === 'stamps' ? 'btn-primary' : ''}" data-decoder-tab="stamps">
            Metal Purity Stamps (${data.gemstones.purityStamps.length})
          </button>
          <button type="button" class="btn btn-sm ${activeTab === 'houses' ? 'btn-primary' : ''}" data-decoder-tab="houses">
            Signed Jewelry Houses (${allHouses.length})
          </button>
        </div>
        <input
          type="search"
          class="input"
          id="decoderSearchInput"
          value="${escapeHtml(searchQuery)}"
          placeholder="Search e.g. 750, PT950, GF, Cartier, Belperron…"
          style="max-width: 300px; padding: 0.45rem 0.75rem; font-size: 0.84rem;"
        />
      </div>

      <p class="field-hint">
        Click any stamp or maison below to add it to your active piece's dossier. Reference guide only — physical testing (XRF/assay) and hallmark authentication are performed by Rayan Gems Inc.
      </p>

      ${
        activeTab === 'stamps'
          ? `<div class="decoder-list">
              ${
                stamps.length
                  ? stamps
                      .map(
                        (s, i) => `
                          <button type="button" class="decoder-item" data-pick-stamp="${i}">
                            <div class="decoder-item-head">
                              <span class="decoder-stamp">${escapeHtml(s.stamp)}</span>
                              <span class="decoder-metal">${escapeHtml(s.metal)} · ${escapeHtml(s.nominal)}</span>
                            </div>
                            <div class="decoder-note">${escapeHtml(s.note)}</div>
                          </button>
                        `
                      )
                      .join('')
                  : `<p class="dossier-empty">No matching purity stamps found.</p>`
              }
            </div>`
          : `<div class="decoder-list">
              ${
                houses.length
                  ? houses
                      .map(
                        (h, i) => `
                          <button type="button" class="decoder-item" data-pick-house="${i}">
                            <div class="decoder-item-head">
                              <span class="decoder-stamp">${escapeHtml(h.name)}</span>
                              <span class="decoder-metal">${escapeHtml(h.activePeriod)}</span>
                            </div>
                            <div class="decoder-note">${escapeHtml(h.hallmarkNotes)}</div>
                          </button>
                        `
                      )
                      .join('')
                  : `<p class="dossier-empty">No matching jewelry houses found.</p>`
              }
            </div>`
      }
    `;

    const searchInput = bodyEl.querySelector('#decoderSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        const pos = e.target.selectionStart;
        render();
        const nextInput = bodyEl.querySelector('#decoderSearchInput');
        if (nextInput) {
          nextInput.focus();
          nextInput.setSelectionRange(pos, pos);
        }
      });
    }

    bodyEl.querySelectorAll('[data-decoder-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.decoderTab;
        render();
      });
    });

    bodyEl.querySelectorAll('[data-pick-stamp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = stamps[Number(btn.dataset.pickStamp)];
        if (picked && onSelect) onSelect({ kind: 'stamp', value: `${picked.stamp} (${picked.metal})` });
        close();
      });
    });

    bodyEl.querySelectorAll('[data-pick-house]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = houses[Number(btn.dataset.pickHouse)];
        if (picked && onSelect) onSelect({ kind: 'house', value: picked.name });
        close();
      });
    });
  }

  function open(defaultTab = 'stamps') {
    activeTab = defaultTab;
    searchQuery = '';
    render();
    modalEl.hidden = false;
    const input = bodyEl.querySelector('#decoderSearchInput');
    if (input) input.focus();
  }

  function close() {
    modalEl.hidden = true;
  }

  closeBtn.addEventListener('click', close);
  modalEl.addEventListener('click', (e) => {
    if (e.target === modalEl) close();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !modalEl.hidden) close();
  });

  return { open, close };
}
