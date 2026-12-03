/**
 * SmartCity Connect - Interactive City Map Module
 * Uses Google Maps JavaScript API, AdvancedMarkerElement, InfoWindow, and PlaceAutocompleteElement
 */

function escapeMapHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeCategoryPin(bgColor, emoji) {
  const el = document.createElement('div');
  el.style.cssText = `background:${bgColor};color:#fff;width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 8px rgba(0,0,0,0.35);font-size:17px;border:2.5px solid #fff;cursor:pointer;`;
  el.textContent = emoji;
  return el;
}

async function initCityMap() {
  const mapElement = document.getElementById('full-map');
  if (!mapElement) return;

  if (typeof google === 'undefined' || !google.maps?.importLibrary) {
    mapElement.innerHTML =
      '<div class="d-flex align-items-center justify-content-center h-100 text-muted p-4 text-center">Google Maps could not be initialized. Please check your API key configuration.</div>';
    return;
  }

  const initialLat = Number(mapElement.getAttribute('data-lat')) || 12.9716;
  const initialLng = Number(mapElement.getAttribute('data-lng')) || 77.5946;
  const initialZoom = Number(mapElement.getAttribute('data-zoom')) || 12;
  const initialCategory = mapElement.getAttribute('data-category') || 'all';

  try {
    const [{ Map, InfoWindow }, { AdvancedMarkerElement }, { PlaceAutocompleteElement }] =
      await Promise.all([
        google.maps.importLibrary('maps'),
        google.maps.importLibrary('marker'),
        google.maps.importLibrary('places'),
      ]);

    const map = new Map(mapElement, {
      center: { lat: initialLat, lng: initialLng },
      zoom: initialZoom,
      mapId: 'DEMO_MAP_ID',
      gestureHandling: 'greedy',
      internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
    });

    const sharedInfoWindow = new InfoWindow();
    const facilityMarkers = [];
    const complaintMarkers = [];
    let userLocationMarker = null;

    function applyLayerFilter(selected) {
      facilityMarkers.forEach(function (entry) {
        entry.marker.map = selected === 'all' || entry.category === selected ? map : null;
      });
      complaintMarkers.forEach(function (entry) {
        entry.marker.map = selected === 'all' || selected === 'complaints' ? map : null;
      });
    }

    // Load Facilities
    fetch('/api/facilities')
      .then((res) => res.json())
      .then((data) => {
        data.forEach(function (fac) {
          let color = '#059669';
          let emoji = '🗑️';
          let badgeClass = 'badge-waste';
          if (fac.category === 'Hospital Services') {
            color = '#dc2626';
            emoji = '🏥';
            badgeClass = 'badge-hospital';
          } else if (fac.category === 'Road Management') {
            color = '#d97706';
            emoji = '🛣️';
            badgeClass = 'badge-road';
          }

          const marker = new AdvancedMarkerElement({
            map,
            position: { lat: Number(fac.latitude), lng: Number(fac.longitude) },
            title: fac.name || fac.service_name,
          });
          marker.append(makeCategoryPin(color, emoji));

          const popupHtml = `
            <div style="min-width: 230px; max-width: 280px;">
              <span class="badge ${badgeClass} mb-1">${escapeMapHtml(fac.category)}</span>
              <h6 class="fw-bold mb-1">${escapeMapHtml(fac.name || fac.service_name)}</h6>
              <p class="small text-muted mb-1"><i class="fa-solid fa-location-dot me-1"></i> ${escapeMapHtml(fac.address)}</p>
              <div class="small p-2 bg-light rounded mb-2">${escapeMapHtml(fac.details || fac.description || '')}</div>
              <div class="d-flex justify-content-between align-items-center small">
                <span class="text-success"><i class="fa-regular fa-clock me-1"></i> ${escapeMapHtml(fac.operating_hours || 'Regular')}</span>
                <a href="tel:${escapeMapHtml(fac.contact_number || fac.contact)}" class="fw-bold text-decoration-none"><i class="fa-solid fa-phone me-1"></i> Call</a>
              </div>
            </div>
          `;

          marker.addListener('click', function () {
            sharedInfoWindow.setContent(popupHtml);
            sharedInfoWindow.open({ map, anchor: marker });
          });

          facilityMarkers.push({ marker, category: fac.category });
        });
        applyLayerFilter(initialCategory);
      })
      .catch((err) => console.error('Facilities load error:', err));

    // Load Complaints on Map
    fetch('/api/complaints-map')
      .then((res) => res.json())
      .then((complaints) => {
        complaints.forEach(function (cmp) {
          const marker = new AdvancedMarkerElement({
            map,
            position: { lat: Number(cmp.latitude), lng: Number(cmp.longitude) },
            title: cmp.title,
          });
          marker.append(makeCategoryPin('#7c3aed', '⚠️'));

          const popupHtml = `
            <div style="min-width: 230px; max-width: 280px;">
              <span class="badge text-white mb-1" style="background:#7c3aed;">Civic Complaint</span>
              <span class="badge bg-light text-dark border mb-1">${escapeMapHtml(cmp.status)}</span>
              <h6 class="fw-bold mb-1">${escapeMapHtml(cmp.title)}</h6>
              <p class="small text-muted mb-1"><i class="fa-solid fa-location-dot me-1"></i> ${escapeMapHtml(cmp.location_name || cmp.readable_address)}</p>
              <p class="small mb-2">${escapeMapHtml(cmp.description)}</p>
              <a href="/track/${encodeURIComponent(cmp.tracking_id)}" class="btn btn-sm btn-primary w-100">Track Complaint (${escapeMapHtml(cmp.tracking_id)})</a>
            </div>
          `;

          marker.addListener('click', function () {
            sharedInfoWindow.setContent(popupHtml);
            sharedInfoWindow.open({ map, anchor: marker });
          });

          complaintMarkers.push({ marker, category: 'complaints' });
        });
        applyLayerFilter(initialCategory);
      })
      .catch((err) => console.error('Complaints map load error:', err));

    // Layer Filter Buttons
    document.querySelectorAll('.filter-pill').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
        this.classList.add('active');
        const selected = this.getAttribute('data-layer') || 'all';
        applyLayerFilter(selected);
      });
    });

    // Optional Place Autocomplete Search on City Map
    const searchHost = document.getElementById('city-map-autocomplete');
    if (searchHost) {
      const autocompleteEl = new PlaceAutocompleteElement({
        locationBias: { radius: 25000, center: { lat: initialLat, lng: initialLng } },
      });
      autocompleteEl.setAttribute('internal-usage-attribution-ids', 'gmp_mcp_codeassist_v1_aistudio');
      autocompleteEl.placeholder = 'Jump to any area, landmark, or hospital...';
      autocompleteEl.style.width = '100%';
      searchHost.replaceChildren(autocompleteEl);

      autocompleteEl.addEventListener('gmp-select', async function (event) {
        try {
          const place = event.placePrediction?.toPlace();
          if (!place) return;
          await place.fetchFields({
            fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
          });
          if (place.viewport) {
            map.fitBounds(place.viewport);
          } else if (place.location) {
            map.setCenter(place.location);
            map.setZoom(15);
          }
          if (place.location) {
            if (!userLocationMarker) {
              userLocationMarker = new AdvancedMarkerElement({ map, position: place.location });
              userLocationMarker.append(makeCategoryPin('#2563eb', '🔎'));
            } else {
              userLocationMarker.position = place.location;
              userLocationMarker.map = map;
            }
            sharedInfoWindow.setContent(
              `<div style="min-width:200px;"><h6 class="fw-bold mb-1">${escapeMapHtml(place.displayName || 'Selected Area')}</h6><p class="small text-muted mb-0">${escapeMapHtml(place.formattedAddress || '')}</p></div>`
            );
            sharedInfoWindow.open({ map, anchor: userLocationMarker });
          }
        } catch (err) {
          console.error('City map search error:', err);
        }
      });
    }

    // Locate User GPS
    const locateBtn = document.getElementById('btn-locate-user');
    if (locateBtn) {
      locateBtn.addEventListener('click', function () {
        if (!navigator.geolocation) {
          alert('Geolocation not supported by browser.');
          return;
        }
        navigator.geolocation.getCurrentPosition(function (pos) {
          const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          map.setCenter(coords);
          map.setZoom(15);

          if (!userLocationMarker) {
            userLocationMarker = new AdvancedMarkerElement({
              map,
              position: coords,
              title: 'You are here',
            });
            userLocationMarker.append(makeCategoryPin('#2563eb', '📍'));
          } else {
            userLocationMarker.position = coords;
            userLocationMarker.map = map;
          }

          sharedInfoWindow.setContent('<div><strong>You are here</strong></div>');
          sharedInfoWindow.open({ map, anchor: userLocationMarker });
        });
      });
    }
  } catch (err) {
    console.error('Google Map initialization failed:', err);
    if (String(err).includes('OverQuota') || String(err).includes('Quota')) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
    mapElement.innerHTML =
      '<div class="d-flex align-items-center justify-content-center h-100 text-muted p-4 text-center">Unable to load interactive Google Map right now.</div>';
  }
}

document.addEventListener('DOMContentLoaded', initCityMap);
