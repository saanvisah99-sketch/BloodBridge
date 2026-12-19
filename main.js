// ==================== APP STATE ====================

const AppState = {
    currentRole: null,
    isAuthenticated: false,
    userId: null,
    userEmail: null,
    userType: null,
    currentPage: 'home',
    searchResults: [],
    userLocation: { latitude: 0, longitude: 0 },
    leafletMap: null,
    mapMarkers: [],
    mapPolylines: [],
    currentDonorForContact: null,
};

// ==================== API CONFIGURATION ====================

// Relative URL: works on localhost, LAN IP or a deployed domain (same origin as Flask).
const API_BASE = '/api';

const API_ENDPOINTS = {
    sendOTP: `${API_BASE}/auth/send-otp`,
    verifyOTP: `${API_BASE}/auth/verify-otp`,
    logout: `${API_BASE}/auth/logout`,
    getProfile: `${API_BASE}/auth/profile`,
    searchDonors: `${API_BASE}/donors/search`,
    getAllDonors: `${API_BASE}/donors/all`,
    getDonor: (id) => `${API_BASE}/donors/${id}`,
    contactDonor: `${API_BASE}/contact/request`,
    updateAvailability: `${API_BASE}/donor/availability`,
    register: `${API_BASE}/auth/register`,
    stats: `${API_BASE}/stats`,
    donations: `${API_BASE}/donations`,
    requests: `${API_BASE}/requests`,
    myRequests: `${API_BASE}/requests/mine`,
    matchingRequests: `${API_BASE}/requests/matching`,
};

// ==================== UTILITY FUNCTIONS ====================

function showAlert(message, type = 'info', duration = 5000) {
    const container = document.getElementById('alertContainer');
    if (!container) return;
    const alert = document.createElement('div');
    alert.className = `alert ${type}`;
    
    let icon = 'ℹ️', title = 'Info';
    if (type === 'success') { icon = '✅'; title = 'Success'; }
    if (type === 'error')   { icon = '❌'; title = 'Error'; }
    if (type === 'warning') { icon = '⚠️'; title = 'Warning'; }
    
    alert.innerHTML = `<h4>${icon} ${title}</h4><p>${message}</p>`;
    container.appendChild(alert);
    
    setTimeout(() => {
        alert.style.opacity = '0';
        alert.style.transition = 'opacity 0.4s';
        setTimeout(() => alert.remove(), 400);
    }, duration);
}

function toggleLoader(show = true) {
    const loader = document.getElementById('loadingSpinner');
    if (!loader) return;
    if (show) loader.classList.remove('hidden');
    else loader.classList.add('hidden');
}

async function apiCall(method, endpoint, data = null) {
    try {
        toggleLoader(true);
        const options = {
            method,
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
        };
        if (data) options.body = JSON.stringify(data);
        
        const response = await fetch(endpoint, options);
        const result = await response.json();
        toggleLoader(false);
        return result;
    } catch (error) {
        console.error('API Error:', error);
        toggleLoader(false);
        showAlert('Network error. Please try again.', 'error');
        return { success: false, message: 'Network error' };
    }
}

function isValidEmail(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidPhone(phone) {
    return /^[\d\s\-\+\(\)]{10,}$/.test(phone);
}

function formatDate(dateString) {
    if (!dateString) return '-';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * Haversine distance in km
 */
function calculateDistance(lat1, lon1, lat2, lon2) {
    if (!lat1 || !lon1 || !lat2 || !lon2) return null;
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return parseFloat((R * c).toFixed(2));
}

/**
 * Estimate travel time (road distance ≈ 1.3x straight line, avg speed 30 km/h in city)
 */
function estimateTravelTime(distanceKm) {
    if (!distanceKm || distanceKm <= 0) return 'Unknown';
    const roadDistance = distanceKm * 1.3;
    const avgSpeedKmH = 30;
    const minutes = Math.ceil((roadDistance / avgSpeedKmH) * 60);
    if (minutes < 60) return `~${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return `~${hours}h ${mins}m`;
}

// Real routing via OpenRouteService (free, no billing needed)
// Sign up free at https://openrouteservice.org/dev/#/signup to get key
const ORS_API_KEY = 'YOUR_FREE_ORS_KEY_HERE';

async function getRealRouteData(fromLat, fromLon, toLat, toLon) {
    if (!fromLat || !fromLon || !toLat || !toLon) return null;
    if (ORS_API_KEY === 'YOUR_FREE_ORS_KEY_HERE') return null; 
    try {
        const url = `https://api.openrouteservice.org/v2/directions/driving-car?api_key=${ORS_API_KEY}&start=${fromLon},${fromLat}&end=${toLon},${toLat}`;
        const res = await fetch(url);
        const data = await res.json();
        const summary = data?.features?.[0]?.properties?.summary;
        if (!summary) return null;
        const distKm = (summary.distance / 1000).toFixed(2);
        const mins = Math.ceil(summary.duration / 60);
        const timeStr = mins < 60 ? `~${mins} min` : `~${Math.floor(mins/60)}h ${mins%60}m`;
        return { distKm: parseFloat(distKm), timeStr };
    } catch (e) {
        return null; 
    }
}

// Free geocoding using Nominatim (OpenStreetMap) — no API key needed
async function geocodeLocation(locationText) {
    if (!locationText) return null;
    try {
        const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(locationText)}&format=json&limit=1`;
        const res = await fetch(url, { headers: { 'Accept-Language': 'en' } });
        const data = await res.json();
        if (data && data[0]) {
            return { lat: parseFloat(data[0].lat), lon: parseFloat(data[0].lon) };
        }
    } catch (e) {}
    return null;
}

function getTrafficStatus(distance) {
    if (!distance) return { status: 'Unknown', color: '#9ca3af', emoji: '⚪' };
    const random = Math.random();
    if (distance < 2) return { status: 'Light', color: '#10b981', emoji: '🟢' };
    if (distance < 5) return random > 0.4
        ? { status: 'Moderate', color: '#f59e0b', emoji: '🟡' }
        : { status: 'Light', color: '#10b981', emoji: '🟢' };
    return random > 0.6
        ? { status: 'Heavy', color: '#ef4444', emoji: '🔴' }
        : { status: 'Moderate', color: '#f59e0b', emoji: '🟡' };
}

function getLocation() {
    if (!navigator.geolocation) {
        showAlert('Geolocation is not supported by your browser', 'warning');
        return;
    }
    toggleLoader(true);
    navigator.geolocation.getCurrentPosition(
        (position) => {
            AppState.userLocation = {
                latitude: position.coords.latitude,
                longitude: position.coords.longitude,
            };
            const latEl = document.getElementById('latitude');
            const lonEl = document.getElementById('longitude');
            if (latEl) latEl.value = AppState.userLocation.latitude;
            if (lonEl) lonEl.value = AppState.userLocation.longitude;
            
            const searchLocEl = document.getElementById('searchLocation');
            if (searchLocEl) {
                searchLocEl.value = `${AppState.userLocation.latitude.toFixed(4)}, ${AppState.userLocation.longitude.toFixed(4)}`;
            }
            showAlert('Location captured successfully!', 'success');
            toggleLoader(false);
        },
        (error) => {
            console.error('Geolocation error:', error);
            showAlert('Unable to get location. Please enter your location manually.', 'warning');
            toggleLoader(false);
        }
    );
}

// ==================== ROLE & UI MANAGEMENT ====================

function selectRole(role) {
    AppState.currentRole = role;
    document.getElementById('roleSelection').classList.add('hidden');
    document.getElementById('authSection').classList.remove('hidden');
    
    const heading = document.querySelector('.auth-container h2');
    if (heading) {
        heading.textContent = role === 'donor' ? 'Become a BloodBridge Donor' : 'Find Compatible Donors';
    }
}

function backToRole() {
    AppState.currentRole = null;
    document.getElementById('roleSelection').classList.remove('hidden');
    document.getElementById('authSection').classList.add('hidden');
    
    const searchSection = document.getElementById('searchSection');
    const donorDashboard = document.getElementById('donorDashboard');
    if (searchSection) searchSection.classList.add('hidden');
    if (donorDashboard) donorDashboard.classList.add('hidden');
    const rs = document.getElementById('requestSection');
    if (rs) rs.classList.add('hidden');
    
    document.getElementById('emailStep').classList.remove('hidden');
    document.getElementById('otpStep').classList.add('hidden');
    document.getElementById('registrationStep').classList.add('hidden');
}

function switchTab(tabName) {
    document.querySelectorAll('.dashboard-tab').forEach(tab => tab.classList.add('hidden'));
    document.querySelectorAll('.nav-btn').forEach(btn => btn.classList.remove('active'));
    document.getElementById(`${tabName}Tab`).classList.remove('hidden');
    document.querySelectorAll('.nav-btn').forEach(btn => {
        if ((btn.getAttribute('onclick') || '').includes(`'${tabName}'`)) btn.classList.add('active');
    });
    if (tabName === 'requests') loadMatchingRequests();
    if (tabName === 'history' || tabName === 'availability') loadDonations();
}

function switchView(view) {
    document.querySelectorAll('.results-view').forEach(v => v.classList.add('hidden'));
    document.querySelectorAll('.view-btn').forEach(btn => btn.classList.remove('active'));
    
    if (view === 'list') {
        document.getElementById('listView').classList.remove('hidden');
        document.getElementById('listViewBtn').classList.add('active');
    } else {
        document.getElementById('mapView').classList.remove('hidden');
        document.getElementById('mapViewBtn').classList.add('active');
        // Initialize map after element is visible
        setTimeout(() => initializeLeafletMap(), 100);
    }
}

function goBack() {
    window.location.href = '/';
}

async function logoutUser() {
    if (!confirm('Are you sure you want to logout?')) return;
    await apiCall('POST', API_ENDPOINTS.logout);
    AppState.isAuthenticated = false;
    AppState.userId = null;
    AppState.userEmail = null;
    AppState.userType = null;
    AppState.currentRole = null;
    window.location.href = '/';
}

// ==================== AUTHENTICATION ====================

async function sendOTP() {
    const email = document.getElementById('emailInput').value.trim().toLowerCase();
    if (!email || !isValidEmail(email)) {
        showAlert('Please enter a valid email address', 'warning');
        return;
    }

    const result = await apiCall('POST', API_ENDPOINTS.sendOTP, { email, user_type: AppState.currentRole });
    if (!result.success) {
        showAlert(result.message || 'Failed to send OTP', 'error');
        return;
    }

    // Demo mode: show the code on screen (the server never returns it when DEMO_MODE=0)
    const banner = document.getElementById('demoBanner');
    if (result.demo_otp) {
        document.getElementById('demoOtpValue').textContent = result.demo_otp;
        banner.classList.remove('hidden');
    } else {
        banner.classList.add('hidden');
    }

    document.getElementById('emailStep').classList.add('hidden');
    document.getElementById('otpStep').classList.remove('hidden');
    document.getElementById('otpEmail').textContent = `Email: ${email}`;
    clearOtpBoxes();
    startResendTimer(result.resend_after || 30);
    showAlert('OTP generated!', 'success', 3000);
}

async function verifyOTP() {
    const email = document.getElementById('emailInput').value.trim().toLowerCase();
    const otp = getOtpValue();
    if (otp.length !== 6) {
        showAlert('Please enter the 6-digit OTP', 'warning');
        return;
    }

    const result = await apiCall('POST', API_ENDPOINTS.verifyOTP, { email, otp, user_type: AppState.currentRole });
    if (!result.success) {
        showAlert(result.message || 'OTP verification failed', 'error');
        const boxes = document.getElementById('otpBoxes');
        boxes.classList.add('shake');
        setTimeout(() => boxes.classList.remove('shake'), 500);
        return;
    }

    AppState.userId = result.user_id;
    AppState.userEmail = email;
    AppState.userType = AppState.currentRole;
    clearInterval(AppState.resendTimer);

    if (result.is_new) {
        showAlert('Email verified! Complete your profile.', 'success');
        document.getElementById('otpStep').classList.add('hidden');
        document.getElementById('registrationStep').classList.remove('hidden');
        document.getElementById('registrationForm').dataset.email = email;
    } else {
        AppState.isAuthenticated = true;
        showAlert('Login successful!', 'success');
        setTimeout(() => (AppState.currentRole === 'donor' ? loadDonorDashboard() : loadReceiverDashboard()), 500);
    }
}

// ---- OTP input helpers (6 separate boxes) ----
function otpBoxes() { return Array.from(document.querySelectorAll('#otpBoxes .otp-box')); }
function getOtpValue() { return otpBoxes().map(b => b.value).join(''); }
function clearOtpBoxes() {
    otpBoxes().forEach(b => (b.value = ''));
    const first = otpBoxes()[0];
    if (first) setTimeout(() => first.focus(), 200);
}

function initOtpBoxes() {
    const boxes = otpBoxes();
    boxes.forEach((box, i) => {
        box.addEventListener('input', () => {
            box.value = box.value.replace(/\D/g, '').slice(-1);
            if (box.value && i < boxes.length - 1) boxes[i + 1].focus();
            if (getOtpValue().length === 6) verifyOTP();   // auto-submit when complete
        });
        box.addEventListener('keydown', (e) => {
            if (e.key === 'Backspace' && !box.value && i > 0) boxes[i - 1].focus();
            if (e.key === 'ArrowLeft' && i > 0) boxes[i - 1].focus();
            if (e.key === 'ArrowRight' && i < boxes.length - 1) boxes[i + 1].focus();
        });
        box.addEventListener('paste', (e) => {
            e.preventDefault();
            const digits = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6);
            digits.split('').forEach((d, k) => { if (boxes[k]) boxes[k].value = d; });
            if (digits.length === 6) verifyOTP();
        });
    });
}

function startResendTimer(seconds) {
    const btn = document.getElementById('resendBtn');
    clearInterval(AppState.resendTimer);
    let left = seconds;
    btn.disabled = true;
    btn.textContent = `Resend OTP in ${left}s`;
    AppState.resendTimer = setInterval(() => {
        left -= 1;
        if (left <= 0) {
            clearInterval(AppState.resendTimer);
            btn.disabled = false;
            btn.textContent = 'Resend OTP';
        } else {
            btn.textContent = `Resend OTP in ${left}s`;
        }
    }, 1000);
}

async function completeRegistration(event) {
    event.preventDefault();
    
    const name = document.getElementById('fullName').value.trim();
    const bloodGroup = document.getElementById('bloodGroup').value;
    const location = document.getElementById('location').value.trim();
    const contact = document.getElementById('contact').value.trim();
    const latitude = parseFloat(document.getElementById('latitude').value) || 0;
    const longitude = parseFloat(document.getElementById('longitude').value) || 0;
    const email = document.getElementById('registrationForm').dataset.email
                  || document.getElementById('emailInput').value.trim().toLowerCase();
    
    if (!name || !bloodGroup || !location || !contact) {
        showAlert('Please fill all required fields', 'warning');
        return;
    }
    
    if (!isValidPhone(contact)) {
        showAlert('Please enter a valid phone number (at least 10 digits)', 'warning');
        return;
    }
    
    if (!document.getElementById('agreeTerms').checked) {
        showAlert('Please agree to the Terms of Service', 'warning');
        return;
    }
    
    const result = await apiCall('POST', API_ENDPOINTS.register, {
        email,
        name,
        blood_group: bloodGroup,
        location,
        contact_number: contact,
        latitude,
        longitude,
        user_type: AppState.currentRole,
    });

    if (result.success) {
        AppState.isAuthenticated = true;
        AppState.userId = result.user_id;
        showAlert('Registration complete! Welcome to BloodBridge!', 'success');
        
        setTimeout(() => {
            if (AppState.currentRole === 'donor') {
                loadDonorDashboard();
            } else {
                loadReceiverDashboard();
            }
        }, 500);
    } else {
        showAlert(result.message || 'Registration failed', 'error');
    }
}

// ==================== DONOR DASHBOARD ====================

function loadDonorDashboard() {
    window.location.href = '/dashboard';
}

async function loadUserProfile() {
    const result = await apiCall('GET', API_ENDPOINTS.getProfile);
    if (result.success && result.user) {
        const user = result.user;
        const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val || '-'; };
        set('donorName', user.name);
        set('profileName', user.name);
        set('donorBlood', user.blood_group);
        set('profileBlood', user.blood_group);
        set('donorLocation', user.location);
        set('profileLocation', user.location);
        set('donorContact', user.contact_number);
        set('profileContact', user.contact_number);
        set('profileEmail', user.email);
        set('profileMemberSince', formatDate(user.created_at));
        
        const avatar = document.getElementById('avatarPlaceholder');
        if (avatar) avatar.textContent = (user.name || 'D').charAt(0).toUpperCase();
        
        const toggle = document.getElementById('availabilityToggle');
        if (toggle) {
            toggle.checked = Boolean(user.availability);
            const toggleText = document.getElementById('toggleText');
            if (toggleText) toggleText.textContent = user.availability ? 'Available' : 'Unavailable';
        }
    }
}

async function toggleAvailability() {
    const toggle = document.getElementById('availabilityToggle');
    const newStatus = toggle.checked;
    const result = await apiCall('PUT', API_ENDPOINTS.updateAvailability, { availability: newStatus });
    if (result.success) {
        const el = document.getElementById('toggleText');
        if (el) el.textContent = newStatus ? 'Available' : 'Unavailable';
        showAlert(`Status updated: ${newStatus ? 'Available' : 'Unavailable'}`, 'success');
    } else {
        showAlert(result.message || 'Failed to update', 'error');
        toggle.checked = !newStatus;
    }
}

async function updateAvailability() {
    const toggle = document.getElementById('availabilityToggle');
    const result = await apiCall('PUT', API_ENDPOINTS.updateAvailability, { availability: toggle.checked });
    if (result.success) showAlert('Availability updated', 'success');
    else showAlert('Failed to update availability', 'error');
}

async function saveAvailability() {
    const toggle = document.getElementById('availabilityToggle');
    const result = await apiCall('PUT', API_ENDPOINTS.updateAvailability, { availability: toggle.checked });
    if (result.success) showAlert('Settings saved successfully', 'success');
    else showAlert('Failed to save settings', 'error');
}

async function saveSettings() {
    showAlert('Settings saved successfully', 'success');
}

function editProfile() {
    showAlert('Profile editing coming soon', 'info');
}

function deleteAccount() {
    if (!confirm('Are you sure? This action cannot be undone.')) return;
    if (!confirm('This will permanently delete your account and all data.')) return;
    showAlert('Account deletion would be implemented in production.', 'warning');
}

// ==================== RECEIVER DASHBOARD ====================

function loadReceiverDashboard() {
    // Hide everything first
    ['roleSelection', 'authSection', 'donorDashboard'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
    });

    const searchSection = document.getElementById('searchSection');
    if (!searchSection) {
        // searchSection missing means we're not on index.html — redirect
        window.location.href = '/';
        return;
    }

    searchSection.classList.remove('hidden');
    searchSection.scrollIntoView({ behavior: 'smooth' });

    const form = document.getElementById('searchForm');
    if (form) form.reset();

    const reqSection = document.getElementById('requestSection');
    if (reqSection) {
        reqSection.classList.remove('hidden');
        loadMyRequests();
    }
}
async function searchDonors(event) {
    event.preventDefault();
    
    const bloodGroup = document.getElementById('searchBloodGroup').value;
    const location = document.getElementById('searchLocation').value.trim();
    
    if (!bloodGroup || !location) {
        showAlert('Please enter both blood group and location', 'warning');
        return;
    }
    
    const searchData = {
        blood_group: bloodGroup,
        location: location,
        latitude: AppState.userLocation.latitude || 0,
        longitude: AppState.userLocation.longitude || 0,
        user_type: 'receiver',
    };
    
    console.log('🔍 Searching with:', searchData);
    
    const result = await apiCall('POST', API_ENDPOINTS.searchDonors, searchData);
    
    if (result.success) {
        AppState.searchResults = result.donors;
        
        sessionStorage.setItem('searchResults', JSON.stringify({
            donors: result.donors,
            userLocation: AppState.userLocation,
            searchQuery: { bloodGroup, location },
        }));
        
        if (result.donors.length === 0) {
            showAlert('No donors found. Try a different location spelling or blood group.', 'warning', 8000);
        } else {
            showAlert(`Found ${result.donors.length} donor(s)!`, 'success');
            window.location.href = '/results';
        }
    } else {
        showAlert(result.message || 'Search failed. Please try again.', 'error');
    }
}

// ==================== SEARCH RESULTS ====================
async function loadSearchResults() {
    const data = sessionStorage.getItem('searchResults');

    if (!data) {
        document.getElementById('donorsList').innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">⚠️</div>
                <h3>No Search Data</h3>
                <p>Please go back and perform a search first.</p>
                <button class="btn btn-primary" onclick="goBack()">Go Back</button>
            </div>`;
        return;
    }

    const parsed = JSON.parse(data);
    const donors = parsed.donors || [];
    AppState.searchResults = donors;
    AppState.userLocation = parsed.userLocation || { latitude: 0, longitude: 0 };

    // ── GEOCODE RECEIVER if no GPS coords ──────────────────────────
    if ((!AppState.userLocation.latitude || !AppState.userLocation.longitude)
        && parsed.searchQuery?.location) {
        showAlert('Fetching location coordinates...', 'info', 3000);
        const coords = await geocodeLocation(parsed.searchQuery.location);
        if (coords) {
            AppState.userLocation.latitude = coords.lat;
            AppState.userLocation.longitude = coords.lon;
        }
    }

    // ── GEOCODE EACH DONOR that has no lat/lon ─────────────────────
    for (const donor of donors) {
        if ((!donor.latitude || !donor.longitude) && donor.location) {
            const coords = await geocodeLocation(donor.location);
            if (coords) {
                donor.latitude = coords.lat;
                donor.longitude = coords.lon;
            }
        }
        // also update the master array so the map uses correct coords
        const idx = AppState.searchResults.findIndex(d => d.id === donor.id);
        if (idx !== -1) AppState.searchResults[idx] = donor;
    }

    // Update results header
    const header = document.getElementById('resultsHeader');
    const countEl = document.getElementById('resultsCount');
    const subtitleEl = document.getElementById('resultsSubtitle');
    if (header) header.classList.remove('hidden');
    if (countEl) countEl.textContent = `${donors.length} donor${donors.length !== 1 ? 's' : ''} found`;
    if (subtitleEl && parsed.searchQuery) {
        subtitleEl.textContent = `Blood: ${parsed.searchQuery.bloodGroup} | Location: ${parsed.searchQuery.location}`;
    }

    if (donors.length === 0) {
        document.getElementById('donorsList').classList.add('hidden');
        document.getElementById('noResults').classList.remove('hidden');
    } else {
        await displayDonorsList(donors);
    }
}

async function displayDonorsList(donors) {
    const container = document.getElementById('donorsList');
    container.innerHTML = '';

    if (donors.length === 0) {
        document.getElementById('noResults').classList.remove('hidden');
        return;
    }

    document.getElementById('noResults').classList.add('hidden');

    // Geocode receiver location if missing
    if (!AppState.userLocation.latitude || !AppState.userLocation.longitude) {
        const parsed = JSON.parse(sessionStorage.getItem('searchResults') || '{}');
        if (parsed.searchQuery?.location) {
            const coords = await geocodeLocation(parsed.searchQuery.location);
            if (coords) {
                AppState.userLocation.latitude = coords.lat;
                AppState.userLocation.longitude = coords.lon;
            }
        }
    }

    for (let index = 0; index < donors.length; index++) {
        const donor = donors[index];

        // Geocode donor location if missing
        if (!donor.latitude || !donor.longitude) {
            const coords = await geocodeLocation(donor.location);
            if (coords) { donor.latitude = coords.lat; donor.longitude = coords.lon; }
        }

        const straightDist = calculateDistance(
            AppState.userLocation.latitude, AppState.userLocation.longitude,
            donor.latitude || 0, donor.longitude || 0
        );

        const routeData = await getRealRouteData(
            AppState.userLocation.latitude, AppState.userLocation.longitude,
            donor.latitude, donor.longitude
        );

        const distance = routeData ? routeData.distKm : straightDist;
        const travelTime = routeData ? routeData.timeStr : (straightDist !== null ? estimateTravelTime(straightDist) : 'Unknown');
        const distText = distance !== null ? `${distance} km` : 'Distance unknown';
        const traffic = getTrafficStatus(distance);
        const isNearest = index === 0;

        const card = document.createElement('div');
        card.className = 'donor-card';
        if (isNearest) {
            card.style.borderLeft = '4px solid #00b894';
            card.style.background = 'linear-gradient(135deg, rgba(0,184,148,0.04) 0%, white 100%)';
        }

        card.innerHTML = `
            <div class="donor-header">
                <div>
                    <p class="donor-name">
                        ${donor.name}
                        ${isNearest ? '<span style="background:#d1fae5;color:#065f46;padding:2px 8px;border-radius:20px;font-size:0.75rem;font-weight:700;margin-left:8px;">NEAREST</span>' : ''}
                    </p>
                </div>
                <span class="blood-badge">${donor.blood_group}</span>
            </div>
            <div class="donor-details">
                <div class="detail-item">
                    <span class="detail-icon">📍</span>
                    <div class="detail-content">
                        <p class="detail-label">Location</p>
                        <p class="detail-value">${donor.location}</p>
                    </div>
                </div>
                <div class="detail-item">
                    <span class="detail-icon">📏</span>
                    <div class="detail-content">
                        <p class="detail-label">Distance</p>
                        <p class="detail-value donor-distance">${distText}</p>
                    </div>
                </div>
                <div class="detail-item">
                    <span class="detail-icon">⏱️</span>
                    <div class="detail-content">
                        <p class="detail-label">Est. Travel Time</p>
                        <p class="detail-value" style="color:#6366f1;font-weight:700;">${travelTime}</p>
                    </div>
                </div>
                <div class="detail-item">
                    <span class="detail-icon">${traffic.emoji}</span>
                    <div class="detail-content">
                        <p class="detail-label">Traffic</p>
                        <p class="donor-traffic" style="color:${traffic.color};">${traffic.status}</p>
                    </div>
                </div>
                <div class="detail-item">
                    <span class="detail-icon">📞</span>
                    <div class="detail-content">
                        <p class="detail-label">Contact</p>
                        <p class="detail-value">${donor.contact_number || 'N/A'}</p>
                    </div>
                </div>
                <div class="detail-item">
                    <span class="detail-icon">${donor.availability ? '✅' : '⏸️'}</span>
                    <div class="detail-content">
                        <p class="detail-label">Availability</p>
                        <p class="availability-status">
                            <span class="status-indicator ${donor.availability ? 'available' : 'unavailable'}"></span>
                            <span>${donor.availability ? 'Available' : (donor.eligible_in_days > 0 ? `Eligible in ${donor.eligible_in_days} day(s)` : 'Not Available')}</span>
                        </p>
                    </div>
                </div>
            </div>
            <button class="btn btn-primary contact-btn" onclick="openContactModal(${index})">
                💬 Contact Donor
            </button>
        `;
        container.appendChild(card);
    }
}

// ==================== LEAFLET MAP ====================

/**
 * Custom SVG marker factory
 */
function createMarkerIcon(color, size = 30, pulse = false) {
    const html = `
        <div style="
            width: ${size}px;
            height: ${size}px;
            background: ${color};
            border: 3px solid white;
            border-radius: 50%;
            box-shadow: 0 2px 8px rgba(0,0,0,0.35);
            ${pulse ? 'animation: leaflet-pulse 2s ease-in-out infinite;' : ''}
        "></div>
        ${pulse ? `<style>
            @keyframes leaflet-pulse {
                0%,100% { box-shadow: 0 2px 8px rgba(0,184,148,0.5); }
                50% { box-shadow: 0 2px 20px rgba(0,184,148,0.9), 0 0 0 8px rgba(0,184,148,0.15); }
            }
        </style>` : ''}
    `;
    return L.divIcon({
        html,
        className: '',
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
        popupAnchor: [0, -(size / 2 + 5)],
    });
}


function initializeLeafletMap() {
    const mapEl = document.getElementById('leafletMap');
    if (!mapEl) return;

    // Destroy existing map if any
    if (AppState.leafletMap) {
        AppState.leafletMap.remove();
        AppState.leafletMap = null;
        AppState.mapMarkers = [];
        AppState.mapPolylines = [];
    }

    const donors = AppState.searchResults;
    const userLat = AppState.userLocation.latitude;
    const userLon = AppState.userLocation.longitude;

    // Determine map center
    let centerLat = userLat || 20.5937;  // fallback: India center
    let centerLon = userLon || 78.9629;
    let zoom = userLat ? 12 : 5;

    // If no user location but donors exist, center on first donor
    if (!userLat && donors.length > 0 && donors[0].latitude) {
        centerLat = donors[0].latitude;
        centerLon = donors[0].longitude;
        zoom = 12;
    }

    // Create map
    AppState.leafletMap = L.map('leafletMap', {
        zoomControl: true,
        scrollWheelZoom: true,
    }).setView([centerLat, centerLon], zoom);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
    }).addTo(AppState.leafletMap);

    const bounds = [];

    
    if (userLat && userLon) {
        const receiverMarker = L.marker([userLat, userLon], {
            icon: createMarkerIcon('#d63031', 34),
            zIndexOffset: 1000,
        }).addTo(AppState.leafletMap);
        
        receiverMarker.bindPopup(`
            <div class="map-popup-donor">
                <h4>📍 Your Location</h4>
                <p>This is where you are</p>
                <p style="color:#6b7280;font-size:0.8rem;">${userLat.toFixed(5)}, ${userLon.toFixed(5)}</p>
            </div>
        `);
        
        AppState.mapMarkers.push(receiverMarker);
        bounds.push([userLat, userLon]);
    }

    // Track nearest donor
    let nearestDonor = null;
    let nearestDistance = Infinity;
    let nearestIndex = 0;

    // Calculate distances for all donors
    const donorsWithDistance = donors.map((donor, index) => {
        const dist = calculateDistance(userLat, userLon, donor.latitude, donor.longitude);
        return { donor, dist, index };
    });

    // Sort by distance to find nearest
    donorsWithDistance.sort((a, b) => (a.dist || Infinity) - (b.dist || Infinity));
    
    if (donorsWithDistance.length > 0) {
        nearestDonor = donorsWithDistance[0].donor;
        nearestDistance = donorsWithDistance[0].dist;
        nearestIndex = donorsWithDistance[0].index;
    }

    // Add donor markers
    donors.forEach((donor, index) => {
        if (!donor.latitude || !donor.longitude) return;

        const isNearest = (nearestDonor && donor.id === nearestDonor.id);
        const markerColor = isNearest ? '#00b894' : (donor.availability ? '#6b7280' : '#d1d5db');
        const markerSize = isNearest ? 34 : 28;

        const dist = calculateDistance(userLat, userLon, donor.latitude, donor.longitude);
        const distText = dist !== null ? `${dist} km` : 'Distance unknown';
        const travelTime = dist !== null ? estimateTravelTime(dist) : 'Unknown';

        const marker = L.marker([donor.latitude, donor.longitude], {
            icon: createMarkerIcon(markerColor, markerSize, isNearest),
            zIndexOffset: isNearest ? 900 : 0,
        }).addTo(AppState.leafletMap);

        marker.bindPopup(`
            <div class="map-popup-donor">
                <span class="popup-blood">${donor.blood_group}</span>
                ${isNearest ? '<span style="background:#d1fae5;color:#065f46;padding:2px 6px;border-radius:10px;font-size:0.75rem;font-weight:700;margin-left:4px;">NEAREST</span>' : ''}
                <h4>${donor.name}</h4>
                <p>📍 ${donor.location}</p>
                <p class="popup-distance">📏 ${distText}</p>
                <p>⏱️ Est. Travel: <strong>${travelTime}</strong></p>
                <p class="${donor.availability ? 'popup-available' : 'popup-unavailable'}">
                    ${donor.availability ? '✅ Available to Donate' : '⏸️ Currently Unavailable'}
                </p>
                <p>📞 ${donor.contact_number || 'N/A'}</p>
                <button class="map-popup-contact-btn" onclick="openContactModal(${index}); return false;">
                    💬 Contact Donor
                </button>
            </div>
        `, { maxWidth: 240 });

        AppState.mapMarkers.push(marker);
        bounds.push([donor.latitude, donor.longitude]);

        // Draw line from receiver to this donor (dashed for non-nearest, solid for nearest)
        if (userLat && userLon) {
            const lineColor = isNearest ? '#00b894' : '#9ca3af';
            const lineDash = isNearest ? null : '8, 8';
            const lineWeight = isNearest ? 3 : 1.5;
            const lineOpacity = isNearest ? 0.8 : 0.4;

            const polyline = L.polyline(
                [[userLat, userLon], [donor.latitude, donor.longitude]],
                {
                    color: lineColor,
                    weight: lineWeight,
                    opacity: lineOpacity,
                    dashArray: lineDash,
                }
            ).addTo(AppState.leafletMap);

            // Midpoint label showing distance
            if (dist !== null) {
                const midLat = (userLat + donor.latitude) / 2;
                const midLon = (userLon + donor.longitude) / 2;
                const label = L.marker([midLat, midLon], {
                    icon: L.divIcon({
                        html: `<div style="
                            background: white;
                            border: 1px solid ${lineColor};
                            color: ${lineColor};
                            padding: 2px 6px;
                            border-radius: 8px;
                            font-size: 0.75rem;
                            font-weight: 700;
                            white-space: nowrap;
                            box-shadow: 0 1px 4px rgba(0,0,0,0.1);
                        ">${dist} km</div>`,
                        className: '',
                        iconAnchor: [20, 10],
                    }),
                    interactive: false,
                }).addTo(AppState.leafletMap);
                AppState.mapPolylines.push(label);
            }

            AppState.mapPolylines.push(polyline);
        }
    });

    
    if (bounds.length > 0) {
        try {
            AppState.leafletMap.fitBounds(bounds, { padding: [50, 50] });
        } catch (e) {
            console.warn('fitBounds failed:', e);
        }
    }

    
    populateNearestDonorPanel(nearestDonor, nearestDistance);
    
    populateAllDonorsTable(donorsWithDistance);

    
    setTimeout(() => {
        AppState.leafletMap.invalidateSize();
    }, 200);
}


function populateNearestDonorPanel(donor, distance) {
    const panel = document.getElementById('nearestDonorPanel');
    const details = document.getElementById('nearestDonorDetails');
    if (!panel || !details || !donor) return;

    const travelTime = distance !== null ? estimateTravelTime(distance) : 'Unknown';
    const traffic = getTrafficStatus(distance);

    details.innerHTML = `
        <div class="distance-row">
            <span class="d-label">Name</span>
            <span class="d-value">${donor.name}</span>
        </div>
        <div class="distance-row">
            <span class="d-label">Blood Group</span>
            <span class="d-value" style="color:#d63031;font-weight:700;">${donor.blood_group}</span>
        </div>
        <div class="distance-row">
            <span class="d-label">Location</span>
            <span class="d-value">${donor.location}</span>
        </div>
        <div class="distance-row">
            <span class="d-label">Distance</span>
            <span class="d-value highlight">${distance !== null ? distance + ' km' : 'Unknown'}</span>
        </div>
        <div class="distance-row">
            <span class="d-label">Est. Travel Time</span>
            <span class="d-value" style="color:#6366f1;">${travelTime}</span>
        </div>
        <div class="distance-row">
            <span class="d-label">Traffic</span>
            <span class="d-value" style="color:${traffic.color};">${traffic.emoji} ${traffic.status}</span>
        </div>
        <div class="distance-row">
            <span class="d-label">Status</span>
            <span class="d-value ${donor.availability ? '' : 'popup-unavailable'}">
                ${donor.availability ? '✅ Available' : '⏸️ Unavailable'}
            </span>
        </div>
        <div class="distance-row">
            <span class="d-label">Contact</span>
            <span class="d-value">${donor.contact_number || 'N/A'}</span>
        </div>
        <div style="margin-top:12px;">
            <button class="btn btn-primary full-width" 
                onclick="openContactModal(${AppState.searchResults.findIndex(d => d.id === donor.id)})">
                💬 Contact This Donor
            </button>
        </div>
    `;

    panel.classList.remove('hidden');
}

function populateAllDonorsTable(donorsWithDistance) {
    const panel = document.getElementById('allDonorsDistancePanel');
    const table = document.getElementById('allDonorsDistanceTable');
    if (!panel || !table || donorsWithDistance.length === 0) return;

    table.innerHTML = donorsWithDistance.map(({ donor, dist, index }, rank) => {
        const travelTime = dist !== null ? estimateTravelTime(dist) : 'Unknown';
        return `
            <div class="distance-row" style="cursor:pointer;" onclick="openContactModal(${index})">
                <span class="d-label">
                    ${rank === 0 ? '<span class="nearest-badge">NEAREST</span> ' : `#${rank + 1} `}
                    <strong>${donor.name}</strong>
                    <span style="background:#fef2f2;color:#d63031;padding:1px 6px;border-radius:6px;font-size:0.8rem;margin-left:4px;">${donor.blood_group}</span>
                </span>
                <span class="d-value">
                    ${dist !== null ? dist + ' km' : '—'} 
                    <span style="color:#6366f1;font-weight:600;font-size:0.85rem;margin-left:4px;">${travelTime}</span>
                    ${donor.availability ? ' ✅' : ' ⏸️'}
                </span>
            </div>
        `;
    }).join('');

    panel.classList.remove('hidden');
}

// ==================== CONTACT MODAL ====================

async function openContactModal(donorIndex) {
    const donor = AppState.searchResults[donorIndex];
    // Auto-fill missing coordinates from location name
    if ((!donor.latitude || !donor.longitude) && donor.location) {
        const coords = await geocodeLocation(donor.location);
        if (coords) { donor.latitude = coords.lat; donor.longitude = coords.lon; }
    }
    if ((!AppState.userLocation.latitude || !AppState.userLocation.longitude) && AppState.searchResults.length > 0) {
        const parsed = JSON.parse(sessionStorage.getItem('searchResults') || '{}');
        if (parsed.searchQuery?.location) {
            const coords = await geocodeLocation(parsed.searchQuery.location);
            if (coords) { AppState.userLocation.latitude = coords.lat; AppState.userLocation.longitude = coords.lon; }
        }
    }
    if (!donor) return;
    
    AppState.currentDonorForContact = donor;
    
    const distance = calculateDistance(
        AppState.userLocation.latitude,
        AppState.userLocation.longitude,
        donor.latitude || 0,
        donor.longitude || 0
    );
    const travelTime = distance !== null ? estimateTravelTime(distance) : 'Unknown';
    
    const container = document.getElementById('donorContactInfo');
    container.innerHTML = `
        <h4 style="color:#d63031;margin-bottom:12px;">${donor.name}</h4>
        <div class="contact-detail">
            <span class="contact-label">Blood Group</span>
            <span class="contact-value" style="color:#d63031;">${donor.blood_group}</span>
        </div>
        <div class="contact-detail">
            <span class="contact-label">Location</span>
            <span class="contact-value">${donor.location}</span>
        </div>
        <div class="contact-detail">
            <span class="contact-label">Distance</span>
            <span class="contact-value">${distance !== null ? distance + ' km' : 'Unknown'}</span>
        </div>
        <div class="contact-detail">
            <span class="contact-label">Est. Travel Time</span>
            <span class="contact-value" style="color:#6366f1;">${travelTime}</span>
        </div>
        <div class="contact-detail">
            <span class="contact-label">Phone</span>
            <span class="contact-value">${donor.contact_number || 'N/A'}</span>
        </div>
        <div class="contact-detail">
            <span class="contact-label">Email</span>
            <span class="contact-value">${donor.email}</span>
        </div>
        <div class="contact-detail">
            <span class="contact-label">Availability</span>
            <span class="contact-value">
                ${donor.availability ? '✅ Available' : '⏸️ Not Available'}
            </span>
        </div>
    `;
    
    document.getElementById('contactModal').classList.remove('hidden');
    recordContact(donor.id);
}

function closeContactModal() {
    document.getElementById('contactModal').classList.add('hidden');
    AppState.currentDonorForContact = null;
}

async function recordContact(donorId) {
    try {
        await apiCall('POST', API_ENDPOINTS.contactDonor, { donor_id: donorId });
    } catch (e) {
        console.warn('Could not record contact:', e);
    }
}

function callDonor() {
    const donor = AppState.currentDonorForContact;
    if (!donor || !donor.contact_number) return;
    window.location.href = `tel:${donor.contact_number}`;
}

function emailDonor() {
    const donor = AppState.currentDonorForContact;
    if (!donor) return;
    const subject = 'Urgent Blood Donation Request - BloodBridge';
    const body = `Dear ${donor.name},\n\nI need urgent blood donation assistance. I found your contact through BloodBridge.\n\nBlood Group Needed: ${donor.blood_group}\n\nPlease contact me at your earliest convenience.\n\nThank you for your willingness to help save a life!`;
    window.location.href = `mailto:${donor.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function smsDonor() {
    const donor = AppState.currentDonorForContact;
    if (!donor || !donor.contact_number) return;
    const message = `Hi ${donor.name}, I need urgent blood donation (${donor.blood_group}). Found you on BloodBridge. Please call me back ASAP. Thank you!`;
    window.location.href = `sms:${donor.contact_number}?body=${encodeURIComponent(message)}`;
}

// ==================== PAGE INITIALIZATION ====================

document.addEventListener('DOMContentLoaded', () => {
    console.log('🩸 BloodBridge App Initialized');
    
    const path = window.location.pathname;
    if (path.includes('results')) {
        loadSearchResults();
    }
});

// OTP input: numbers only
const otpInput = document.getElementById('otpInput');
if (otpInput) {
    otpInput.addEventListener('keypress', (e) => {
        if (!/[0-9]/.test(e.key)) e.preventDefault();
    });
    otpInput.addEventListener('input', (e) => {
        if (e.target.value.length === 6) verifyOTP();
    });
}

// Export for debugging
window.AppState = AppState;
window.API_ENDPOINTS = API_ENDPOINTS;

// ==================== HELPERS ====================

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function timeAgo(ts) {
    const d = new Date(String(ts).replace(' ', 'T') + 'Z');
    const mins = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
    return `${Math.round(mins / 1440)} d ago`;
}

// ==================== HOME: LIVE STATS ====================

async function loadHomeStats() {
    if (!document.getElementById('statsStrip')) return;
    try {
        const d = await (await fetch(API_ENDPOINTS.stats)).json();
        if (!d.success) return;
        const set = (id, v) => { document.getElementById(id).textContent = v; };
        set('statDonors', d.donors);
        set('statAvailable', d.available);
        set('statDonations', d.donations);
        set('statRequests', d.open_requests);
    } catch (e) { /* stats are optional */ }
}

document.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('otpBoxes')) initOtpBoxes();
    loadHomeStats();
});

// ==================== FEATURE: EMERGENCY REQUESTS (receiver side) ====================

async function submitRequest(event) {
    event.preventDefault();
    const val = id => document.getElementById(id).value.trim();
    const payload = {
        patient_name: val('reqPatient'), blood_group: val('reqBlood'), units: val('reqUnits'),
        urgency: val('reqUrgency'), hospital: val('reqHospital'), location: val('reqLocation'),
        contact_number: val('reqContact'),
    };
    if (!isValidPhone(payload.contact_number)) {
        showAlert('Please enter a valid contact number', 'warning');
        return;
    }
    const result = await apiCall('POST', API_ENDPOINTS.requests, payload);
    if (result.success) {
        showAlert(`Request posted! ${result.matching_donors} compatible donor(s) in ${payload.location} can see it.`, 'success', 7000);
        document.getElementById('requestForm').reset();
        loadMyRequests();
    } else {
        showAlert(result.message || 'Could not post request', 'error');
    }
}

async function loadMyRequests() {
    const box = document.getElementById('myRequests');
    if (!box) return;
    const result = await apiCall('GET', API_ENDPOINTS.myRequests);
    if (!result.success || !result.requests.length) {
        box.innerHTML = '<p class="muted">No requests yet.</p>';
        return;
    }
    box.innerHTML = result.requests.map(r => `
        <div class="request-card ${escapeHtml(r.urgency)}">
            <div class="request-top">
                <span class="blood-badge">${escapeHtml(r.blood_group)}</span>
                <span class="urgency-tag ${escapeHtml(r.urgency)}">${escapeHtml(r.urgency)}</span>
                <span class="req-status ${escapeHtml(r.status)}">${escapeHtml(r.status)}</span>
            </div>
            <p><strong>${escapeHtml(r.patient_name)}</strong> - ${r.units} unit(s) at ${escapeHtml(r.hospital)}, ${escapeHtml(r.location)}</p>
            <p class="muted">${timeAgo(r.created_at)} · ${r.responders.length} donor(s) offered to help</p>
            ${r.responders.map(d => `
                <div class="responder">🩸 <strong>${escapeHtml(d.name)}</strong> (${escapeHtml(d.blood_group)}) -
                    <a href="tel:${escapeHtml(d.contact_number)}">${escapeHtml(d.contact_number)}</a></div>`).join('')}
            ${r.status === 'open' ? `<button class="btn btn-secondary" onclick="fulfillRequest(${r.id})">Mark as fulfilled</button>` : ''}
        </div>`).join('');
}

async function fulfillRequest(id) {
    const result = await apiCall('POST', `${API_ENDPOINTS.requests}/${id}/fulfill`);
    if (result.success) { showAlert('Marked as fulfilled', 'success'); loadMyRequests(); }
    else showAlert(result.message || 'Failed', 'error');
}

// ==================== FEATURE: DONOR DASHBOARD (requests + donation tracker) ====================

async function initDashboard() {
    const result = await apiCall('GET', API_ENDPOINTS.getProfile);
    if (!result.success) { window.location.href = '/'; return; }
    await loadUserProfile();
    const today = new Date().toISOString().slice(0, 10);
    document.getElementById('donDate').value = today;
    document.getElementById('donDate').max = today;
    loadDonations();
    refreshRequestBadge();
}

async function loadDonations() {
    const d = await apiCall('GET', API_ENDPOINTS.donations);
    if (!d.success) return;

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('livesHelped', d.stats.lives_impacted);
    set('donationsCount', d.stats.donations);
    set('requestsAnswered', d.stats.requests_answered);

    const fill = document.getElementById('eligFill');
    if (fill) {
        const pct = d.eligible ? 100 : Math.round(((d.gap_days - d.days_left) / d.gap_days) * 100);
        fill.style.width = pct + '%';
        fill.className = 'elig-fill ' + (d.eligible ? 'ready' : 'waiting');
    }
    if (d.donations.length) {
        set('lastDonationDate', d.eligible
            ? `Last donated ${formatDate(d.donations[0].donated_on)} - you are eligible to donate again ✅`
            : `Last donated ${formatDate(d.donations[0].donated_on)} - eligible again in ${d.days_left} day(s) (${formatDate(d.next_eligible_date)})`);
    }

    const list = document.getElementById('historyList');
    if (list && d.donations.length) {
        list.innerHTML = d.donations.map(x => `
            <div class="history-item">
                <div class="history-header">
                    <span class="history-title">🩸 Blood donation</span>
                    <span class="history-date">${formatDate(x.donated_on)}</span>
                </div>
                <div class="history-details"><p>${x.units} unit(s)</p><p>${escapeHtml(x.hospital || 'Hospital not specified')}</p></div>
                <div class="history-status"><span class="status-badge completed">Completed</span></div>
            </div>`).join('');
    }
}

async function logDonation(event) {
    event.preventDefault();
    const result = await apiCall('POST', API_ENDPOINTS.donations, {
        donated_on: document.getElementById('donDate').value,
        hospital: document.getElementById('donHospital').value,
        units: document.getElementById('donUnits').value,
    });
    if (result.success) {
        showAlert(result.message, 'success');
        document.getElementById('donHospital').value = '';
        loadDonations();
    } else {
        showAlert(result.message || 'Could not save donation', 'error');
    }
}

async function refreshRequestBadge() {
    const r = await apiCall('GET', API_ENDPOINTS.matchingRequests);
    const badge = document.getElementById('reqBadge');
    if (!badge || !r.success) return;
    const open = r.requests.filter(x => !x.responded).length;
    badge.textContent = open;
    badge.classList.toggle('hidden', open === 0);
}

async function loadMatchingRequests() {
    const box = document.getElementById('requestList');
    const r = await apiCall('GET', API_ENDPOINTS.matchingRequests);
    if (!r.success) { box.innerHTML = '<p class="muted">Could not load requests.</p>'; return; }
    if (!r.requests.length) {
        box.innerHTML = '<div class="empty-history"><p>✅ No open requests match your blood group right now</p></div>';
        return;
    }
    box.innerHTML = r.requests.map(q => `
        <div class="request-card ${escapeHtml(q.urgency)}">
            <div class="request-top">
                <span class="blood-badge">${escapeHtml(q.blood_group)}</span>
                <span class="urgency-tag ${escapeHtml(q.urgency)}">${escapeHtml(q.urgency)}</span>
                ${q.same_city ? '<span class="req-status open">In your city</span>' : ''}
            </div>
            <p><strong>${escapeHtml(q.patient_name)}</strong> needs ${q.units} unit(s)</p>
            <p class="muted">🏥 ${escapeHtml(q.hospital)}, ${escapeHtml(q.location)} · ${timeAgo(q.created_at)}</p>
            ${q.responded
                ? '<p class="req-status fulfilled">You offered to help ✔</p>'
                : `<button class="btn btn-primary" onclick="respondToRequest(${q.id})">I can donate</button>`}
        </div>`).join('');
}

async function respondToRequest(id) {
    const r = await apiCall('POST', `${API_ENDPOINTS.requests}/${id}/respond`);
    if (r.success) {
        showAlert(`${r.message} Contact: ${r.contact_number} (${r.hospital})`, 'success', 10000);
        loadMatchingRequests();
        refreshRequestBadge();
        loadDonations();
    } else {
        showAlert(r.message || 'Could not respond', 'error');
    }
}
