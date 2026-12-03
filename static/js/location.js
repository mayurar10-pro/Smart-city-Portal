/**
 * SmartCity Connect - GPS, Google Maps Picker, Place Autocomplete & Reverse Geocoding Module
 */

let reportMap = null;
let reportMarker = null;
let landmarkFetchTimer = null;

function makePickerPinElement() {
  const pin = document.createElement('div');
  pin.style.cssText =
    'background:#dc2626;color:#fff;width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(0,0,0,0.35);font-size:17px;border:2.5px solid #fff;cursor:grab;';
  pin.textContent = '📍';
  return pin;
}

function readLatLngLiteral(pos) {
  if (!pos) return null;
  const lat = typeof pos.lat === 'function' ? pos.lat() : Number(pos.lat);
  const lng = typeof pos.lng === 'function' ? pos.lng() : Number(pos.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

async function initLocationServices() {
  const gpsBtn = document.getElementById('btn-get-location');
  const latInput = document.getElementById('complaint-lat');
  const lngInput = document.getElementById('complaint-lng');
  const accuracyInput = document.getElementById('complaint-accuracy');
  const addressInput = document.getElementById('complaint-location');
  const accuracyBadge = document.getElementById('location-accuracy-badge');
  const mapContainer = document.getElementById('picker-map');
  const autocompleteHost = document.getElementById('place-autocomplete-host');
  const categoryInput = document.getElementById('complaint-category');
  const titleInput = document.getElementById('complaint-title');
  const landmarkBox = document.getElementById('landmark-context-box');
  const landmarkHiddenInput = document.getElementById('landmark-context-input');
  const landmarkLinksHiddenInput = document.getElementById('landmark-links-json-input');

  function applyCoordinates(lat, lng, accuracy) {
    if (latInput) latInput.value = lat.toFixed(6);
    if (lngInput) lngInput.value = lng.toFixed(6);
    if (accuracyInput && accuracy) accuracyInput.value = String(accuracy);

    if (accuracyBadge) {
      if (accuracy) {
        accuracyBadge.innerHTML = `<span class="badge bg-info-subtle text-info-emphasis border border-info-subtle"><i class="fa-solid fa-satellite-dish me-1"></i> GPS Accuracy: ±${accuracy}m</span>`;
      } else {
        accuracyBadge.innerHTML = `<span class="badge bg-light text-muted border">Coordinates: ${lat.toFixed(4)}, ${lng.toFixed(4)}</span>`;
      }
    }
  }

  function scheduleLandmarkContext(lat, lng, address) {
    if (!landmarkBox) return;
    if (landmarkFetchTimer) clearTimeout(landmarkFetchTimer);
    landmarkFetchTimer = setTimeout(function () {
      fetchLandmarkContext(lat, lng, address);
    }, 450);
  }

  async function fetchLandmarkContext(lat, lng, address) {
    if (!landmarkBox) return;
    landmarkBox.classList.remove('d-none');
    landmarkBox.innerHTML =
      '<div class="small text-muted"><span class="spinner-border spinner-border-sm me-2 text-primary"></span> Finding nearby landmarks via Google Maps Grounding...</div>';

    try {
      const resp = await fetch('/api/gemini/issue-context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat,
          lng,
          address: address || (addressInput ? addressInput.value : ''),
          category: categoryInput ? categoryInput.value : '',
          title: titleInput ? titleInput.value : '',
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.text) {
        landmarkBox.classList.add('d-none');
        return;
      }

      if (landmarkHiddenInput) landmarkHiddenInput.value = data.text;
      if (landmarkLinksHiddenInput) {
        const simplified = Array.isArray(data.places)
          ? data.places.map(function (p) { return { title: p.title, uri: p.uri }; })
          : [];
        landmarkLinksHiddenInput.value = JSON.stringify(simplified);
      }

      const grounding = window.SmartCityGrounding;
      if (grounding) {
        landmarkBox.innerHTML = `
          <div class="p-3 bg-white border rounded-3">
            <div class="small fw-bold text-primary mb-1"><i class="fa-solid fa-compass me-1"></i> Nearby Landmark Context (Google Maps Grounding)</div>
            <div class="small text-secondary">${grounding.renderSafeMarkdown(data.text)}</div>
            ${grounding.renderPlacesLinksHtml(data.places)}
          </div>
        `;
      }
    } catch {
      landmarkBox.classList.add('d-none');
    }
  }

  // Server-side reverse geocoding proxy (avoids client CORS & protects API key)
  async function fetchReverseGeocode(lat, lng) {
    if (!addressInput) return;
    try {
      const response = await fetch(
        `/api/reverse-geocode?lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`
      );
      if (response.status === 429) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        return;
      }
      const data = await response.json().catch(() => ({}));
      if (data && data.error === 'RESOURCE_EXHAUSTED') {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        return;
      }
      if (response.ok && data && data.formattedAddress) {
        addressInput.value = data.formattedAddress;
        scheduleLandmarkContext(lat, lng, data.formattedAddress);
      }
    } catch (err) {
      console.error('Reverse geocode request note:', err);
      if (!addressInput.value) {
        addressInput.value = `Location near (${lat.toFixed(5)}, ${lng.toFixed(5)})`;
      }
    }
  }

  // Initialize Google Map + Draggable AdvancedMarkerElement + PlaceAutocompleteElement
  if (mapContainer && typeof google !== 'undefined' && google.maps?.importLibrary) {
    try {
      const initialLat = parseFloat(latInput ? latInput.value : '12.9716') || 12.9716;
      const initialLng = parseFloat(lngInput ? lngInput.value : '77.5946') || 77.5946;
      const initialPos = { lat: initialLat, lng: initialLng };

      const [{ Map }, { AdvancedMarkerElement }, { PlaceAutocompleteElement }] = await Promise.all([
        google.maps.importLibrary('maps'),
        google.maps.importLibrary('marker'),
        google.maps.importLibrary('places'),
      ]);

      reportMap = new Map(mapContainer, {
        center: initialPos,
        zoom: 14,
        mapId: 'DEMO_MAP_ID',
        gestureHandling: 'cooperative',
        internalUsageAttributionIds: ['gmp_mcp_codeassist_v1_aistudio'],
      });

      reportMarker = new AdvancedMarkerElement({
        map: reportMap,
        position: initialPos,
        gmpDraggable: true,
        title: 'Drag pin to exact issue location',
      });
      reportMarker.append(makePickerPinElement());

      reportMarker.addEventListener('gmp-dragend', function () {
        const coords = readLatLngLiteral(reportMarker.position);
        if (!coords) return;
        applyCoordinates(coords.lat, coords.lng, null);
        fetchReverseGeocode(coords.lat, coords.lng);
      });

      reportMap.addListener('click', function (e) {
        const coords = readLatLngLiteral(e.latLng);
        if (!coords) return;
        reportMarker.position = coords;
        applyCoordinates(coords.lat, coords.lng, null);
        fetchReverseGeocode(coords.lat, coords.lng);
      });

      if (autocompleteHost) {
        const placeAutocomplete = new PlaceAutocompleteElement({
          locationBias: {
            radius: 20000,
            center: initialPos,
          },
        });
        placeAutocomplete.setAttribute('internal-usage-attribution-ids', 'gmp_mcp_codeassist_v1_aistudio');
        placeAutocomplete.placeholder = 'Search street, landmark, or area in city...';
        placeAutocomplete.style.width = '100%';
        autocompleteHost.replaceChildren(placeAutocomplete);

        placeAutocomplete.addEventListener('gmp-select', async function (event) {
          try {
            const placePrediction = event.placePrediction;
            if (!placePrediction) return;
            const place = placePrediction.toPlace();
            await place.fetchFields({
              fields: ['displayName', 'formattedAddress', 'location', 'viewport'],
            });

            if (place.viewport) {
              reportMap.fitBounds(place.viewport);
            } else if (place.location) {
              reportMap.setCenter(place.location);
              reportMap.setZoom(16);
            }

            const coords = readLatLngLiteral(place.location);
            if (coords) {
              reportMarker.position = coords;
              applyCoordinates(coords.lat, coords.lng, null);
            }

            const formatted = place.formattedAddress || place.displayName || '';
            if (addressInput && formatted) {
              addressInput.value = formatted;
            }
            if (coords) {
              scheduleLandmarkContext(coords.lat, coords.lng, formatted);
            }
          } catch (err) {
            console.error('Place autocomplete error:', err);
          }
        });
      }
    } catch (err) {
      console.error('Failed to initialize Google Maps picker:', err);
      if (String(err).includes('OverQuota') || String(err).includes('Quota')) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      mapContainer.innerHTML =
        '<div class="p-4 text-center text-muted small">Interactive map could not load. You can still use GPS or type your street address above.</div>';
    }
  } else if (mapContainer) {
    mapContainer.innerHTML =
      '<div class="p-4 text-center text-muted small">Map preview unavailable. Use GPS or enter the street address manually above.</div>';
  }

  // "Use My Current Location" GPS Button
  if (gpsBtn) {
    gpsBtn.addEventListener('click', function () {
      if (!navigator.geolocation) {
        alert('Geolocation is not supported by your browser. Please select the location manually on the map.');
        return;
      }

      gpsBtn.disabled = true;
      gpsBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Acquiring GPS...';

      navigator.geolocation.getCurrentPosition(
        function (pos) {
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const accuracy = pos.coords.accuracy ? Math.round(pos.coords.accuracy) : null;

          applyCoordinates(lat, lng, accuracy);

          if (reportMap && reportMarker) {
            const coords = { lat, lng };
            reportMarker.position = coords;
            reportMap.setCenter(coords);
            reportMap.setZoom(16);
          }

          fetchReverseGeocode(lat, lng);
          scheduleLandmarkContext(lat, lng, addressInput ? addressInput.value : '');

          gpsBtn.disabled = false;
          gpsBtn.innerHTML = '<i class="fa-solid fa-check text-success me-1"></i> GPS Locked';
        },
        function (err) {
          gpsBtn.disabled = false;
          gpsBtn.innerHTML = '<i class="fa-solid fa-location-crosshairs me-1"></i> Use My Current Location';

          let errMsg = 'Unable to retrieve location.';
          if (err.code === err.PERMISSION_DENIED) {
            errMsg = 'Location permission was denied. You can search an address, drag the pin on the map, or type your address.';
          } else if (err.code === err.TIMEOUT) {
            errMsg = 'GPS request timed out. Please select your location on the map.';
          }
          alert(errMsg);
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 0,
        }
      );
    });
  }
}

document.addEventListener('DOMContentLoaded', initLocationServices);
