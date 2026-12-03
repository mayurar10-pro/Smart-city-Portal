/**
 * SmartCity Connect - Gemini Maps Grounding Client Helper
 * Safely renders Markdown summaries and mandatory Google Maps grounding links/snippets.
 */
(function (global) {
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderSafeMarkdown(md) {
    if (!md) return '';
    const lines = String(md).split(/\r?\n/);
    const htmlParts = [];
    let inList = false;

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i].trim();
      const escaped = escapeHtml(rawLine)
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>');

      if (!rawLine) {
        if (inList) {
          htmlParts.push('</ul>');
          inList = false;
        }
        continue;
      }

      if (/^[-*]\s+/.test(rawLine) || /^\d+\.\s+/.test(rawLine)) {
        if (!inList) {
          htmlParts.push('<ul class="mb-2 ps-3">');
          inList = true;
        }
        const itemText = escaped.replace(/^([-*]|\d+\.)\s+/, '');
        htmlParts.push(`<li class="mb-1">${itemText}</li>`);
      } else {
        if (inList) {
          htmlParts.push('</ul>');
          inList = false;
        }
        if (/^#{1,4}\s+/.test(rawLine)) {
          const headingText = escaped.replace(/^#{1,4}\s+/, '');
          htmlParts.push(`<h6 class="fw-bold text-dark mt-2 mb-1">${headingText}</h6>`);
        } else {
          htmlParts.push(`<p class="mb-2">${escaped}</p>`);
        }
      }
    }

    if (inList) {
      htmlParts.push('</ul>');
    }

    return htmlParts.join('');
  }

  function renderPlacesLinksHtml(places) {
    if (!Array.isArray(places) || places.length === 0) return '';
    const cards = places.map(function (p) {
      const title = escapeHtml(p.title || 'Open in Google Maps');
      const uri = escapeHtml(p.uri || '#');
      const snippets = Array.isArray(p.snippets) && p.snippets.length > 0
        ? `<div class="small text-muted mt-1 fst-italic">"${escapeHtml(p.snippets[0])}"</div>`
        : '';

      return `
        <a href="${uri}" target="_blank" rel="noopener noreferrer" class="list-group-item list-group-item-action py-2 px-3 border rounded-3 mb-2">
          <div class="d-flex justify-content-between align-items-center gap-2">
            <span class="fw-semibold text-primary small">
              <i class="fa-solid fa-map-pin text-danger me-1"></i> ${title}
            </span>
            <span class="badge bg-primary-subtle text-primary small">
              Google Maps <i class="fa-solid fa-arrow-up-right-from-square ms-1"></i>
            </span>
          </div>
          ${snippets}
        </a>
      `;
    });

    return `
      <div class="mt-3 pt-2 border-top">
        <div class="small fw-bold text-muted text-uppercase mb-2">
          <i class="fa-solid fa-location-dot text-danger me-1"></i> Verified Google Maps Sources
        </div>
        <div class="list-group list-group-flush">${cards.join('')}</div>
      </div>
    `;
  }

  function initServiceFinderWidget(containerId) {
    const root = document.getElementById(containerId);
    if (!root) return;

    const form = root.querySelector('[data-finder-form]');
    const input = root.querySelector('[data-finder-input]');
    const categorySel = root.querySelector('[data-finder-category]');
    const gpsCheckbox = root.querySelector('[data-finder-gps]');
    const resultBox = root.querySelector('[data-finder-results]');
    const submitBtn = root.querySelector('[data-finder-submit]');

    async function runSearch(queryText) {
      const q = (queryText || (input ? input.value : '')).trim();
      if (!q) return;

      if (input && queryText) input.value = queryText;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Searching...';
      }
      if (resultBox) {
        resultBox.classList.remove('d-none');
        resultBox.innerHTML = '<div class="text-muted small py-2"><span class="spinner-border spinner-border-sm me-2 text-primary"></span> Querying live Google Maps Grounding...</div>';
      }

      let lat = null;
      let lng = null;

      if (gpsCheckbox && gpsCheckbox.checked && navigator.geolocation) {
        try {
          const pos = await new Promise(function (resolve, reject) {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: false,
              timeout: 5000,
              maximumAge: 60000,
            });
          });
          lat = pos.coords.latitude;
          lng = pos.coords.longitude;
        } catch {
          // Proceed with city center fallback on server
        }
      }

      try {
        const resp = await fetch('/api/gemini/service-finder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: q,
            category: categorySel ? categorySel.value : 'All',
            lat,
            lng,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.error || 'Unable to load service recommendations.');
        }

        if (resultBox) {
          resultBox.innerHTML = `
            <div class="p-3 bg-light rounded-3 border">
              <div class="small text-dark">${renderSafeMarkdown(data.text)}</div>
              ${renderPlacesLinksHtml(data.places)}
            </div>
          `;
        }
      } catch (err) {
        if (resultBox) {
          resultBox.innerHTML = `<div class="alert alert-warning small mb-0">${escapeHtml(err.message || 'Search temporarily unavailable.')}</div>`;
        }
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = '<i class="fa-solid fa-sparkles me-1"></i> Find Services';
        }
      }
    }

    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        runSearch();
      });
    }

    root.querySelectorAll('[data-finder-preset]').forEach(function (chip) {
      chip.addEventListener('click', function () {
        const preset = chip.getAttribute('data-finder-preset');
        const presetCat = chip.getAttribute('data-finder-preset-cat');
        if (categorySel && presetCat) categorySel.value = presetCat;
        runSearch(preset);
      });
    });
  }

  global.SmartCityGrounding = {
    escapeHtml,
    renderSafeMarkdown,
    renderPlacesLinksHtml,
    initServiceFinderWidget,
  };
})(window);
