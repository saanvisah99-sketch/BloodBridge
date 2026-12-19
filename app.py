"""BloodBridge - blood donor matching platform (Flask + SQLite)."""
import math
import os
import secrets
import sqlite3
import time
from datetime import date, datetime, timedelta
from functools import wraps

from flask import Flask, jsonify, render_template, request, session, redirect

app = Flask(__name__)
app.secret_key = os.environ.get('SECRET_KEY', 'dev-only-change-me')
app.config.update(SESSION_COOKIE_SAMESITE='Lax', SESSION_COOKIE_HTTPONLY=True)

# ==================== CONFIGURATION ====================

DATABASE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'bloodbridge.db')

# DEMO_MODE=1 (default): the OTP is printed in the terminal and shown on screen,
# so no email/SMS account is needed. Set DEMO_MODE=0 once a real sender is wired in.
DEMO_MODE = os.environ.get('DEMO_MODE', '1') == '1'

OTP_LENGTH = 6
OTP_TTL_SECONDS = 600          # OTP valid for 10 minutes
OTP_RESEND_COOLDOWN = 30       # seconds before another OTP can be requested
OTP_MAX_ATTEMPTS = 5           # wrong guesses allowed per OTP
DONATION_GAP_DAYS = 90         # minimum gap between whole-blood donations

BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']

# Receiver blood group -> donor blood groups that can give to them
BLOOD_COMPATIBILITY = {
    'O+': ['O+', 'O-'],
    'O-': ['O-'],
    'A+': ['A+', 'A-', 'O+', 'O-'],
    'A-': ['A-', 'O-'],
    'B+': ['B+', 'B-', 'O+', 'O-'],
    'B-': ['B-', 'O-'],
    'AB+': ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
    'AB-': ['A-', 'B-', 'AB-', 'O-'],
}

URGENCY_RANK = {'critical': 0, 'urgent': 1, 'normal': 2}

# ==================== DATABASE ====================


def get_db():
    conn = sqlite3.connect(DATABASE)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    c = conn.cursor()
    c.execute('''CREATE TABLE IF NOT EXISTS donors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        blood_group TEXT NOT NULL,
        location TEXT NOT NULL,
        latitude REAL,
        longitude REAL,
        contact_number TEXT,
        availability BOOLEAN DEFAULT 1,
        user_type TEXT DEFAULT 'donor',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP)''')

    # OTPs are short-lived, so the table is rebuilt on start (schema changed: epoch times + attempts).
    c.execute('DROP TABLE IF EXISTS otp_store')
    c.execute('''CREATE TABLE otp_store (
        email TEXT PRIMARY KEY,
        otp TEXT NOT NULL,
        sent_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0)''')

    c.execute('''CREATE TABLE IF NOT EXISTS search_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, blood_group TEXT,
        location TEXT, search_date TIMESTAMP DEFAULT CURRENT_TIMESTAMP)''')
    c.execute('''CREATE TABLE IF NOT EXISTS contact_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT, receiver_id INTEGER, donor_id INTEGER,
        contact_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP)''')

    # NEW: emergency blood requests + donors who offered to help
    c.execute('''CREATE TABLE IF NOT EXISTS blood_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        requester_id INTEGER NOT NULL,
        patient_name TEXT NOT NULL,
        blood_group TEXT NOT NULL,
        units INTEGER NOT NULL DEFAULT 1,
        hospital TEXT NOT NULL,
        location TEXT NOT NULL,
        contact_number TEXT NOT NULL,
        urgency TEXT NOT NULL DEFAULT 'urgent',
        status TEXT NOT NULL DEFAULT 'open',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)''')
    c.execute('''CREATE TABLE IF NOT EXISTS request_responses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        request_id INTEGER NOT NULL,
        donor_id INTEGER NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(request_id, donor_id))''')

    # NEW: donation log (drives eligibility cooldown + impact stats)
    c.execute('''CREATE TABLE IF NOT EXISTS donations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        donor_id INTEGER NOT NULL,
        donated_on DATE NOT NULL,
        units INTEGER NOT NULL DEFAULT 1,
        hospital TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)''')
    conn.commit()
    conn.close()


# ==================== HELPERS ====================


def login_required(f):
    @wraps(f)
    def wrapper(*args, **kwargs):
        if 'user_id' not in session:
            return jsonify({'success': False, 'message': 'Please log in first'}), 401
        return f(*args, **kwargs)
    return wrapper


def fail(message, code=400):
    return jsonify({'success': False, 'message': message}), code


def parse_day(value):
    return datetime.strptime(value[:10], '%Y-%m-%d').date()


def eligibility(last_donation):
    """Return (eligible_bool, days_left, next_date_iso) from the last donation date string."""
    if not last_donation:
        return True, 0, None
    next_date = parse_day(last_donation) + timedelta(days=DONATION_GAP_DAYS)
    days_left = (next_date - date.today()).days
    return days_left <= 0, max(days_left, 0), next_date.isoformat()


def calculate_distance(lat1, lon1, lat2, lon2):
    """Haversine distance in km (inf if a coordinate is missing)."""
    if not all([lat1, lon1, lat2, lon2]):
        return float('inf')
    R = 6371
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat, dlon = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlon / 2) ** 2
    return R * 2 * math.asin(math.sqrt(a))


# ==================== DAA ALGORITHMS ====================


def linear_search_by_blood_compatible(donors, receiver_group):
    """LINEAR SEARCH - donors whose group can donate TO the receiver."""
    ok = BLOOD_COMPATIBILITY.get(receiver_group, [receiver_group])
    return [d for d in donors if d['blood_group'] in ok]


def linear_search_by_location(donors, location):
    """LINEAR SEARCH - case-insensitive partial match on location."""
    q = location.lower().strip()
    return [d for d in donors if q in d['location'].lower()]


def bubble_sort_by_availability(donors):
    """BUBBLE SORT - available donors first."""
    arr = donors.copy()
    n = len(arr)
    for i in range(n):
        for j in range(0, n - i - 1):
            if arr[j]['availability'] < arr[j + 1]['availability']:
                arr[j], arr[j + 1] = arr[j + 1], arr[j]
    return arr


def greedy_donor_selection(donors, lat, lon):
    """GREEDY - pick the nearest available donors (falls back to all if none available)."""
    pool = [d for d in donors if d['availability']] or donors
    ranked = []
    for d in pool:
        item = dict(d)
        item['distance'] = calculate_distance(lat, lon, d.get('latitude') or 0, d.get('longitude') or 0)
        ranked.append(item)
    ranked.sort(key=lambda x: x['distance'])
    return ranked[:10]


# ==================== PAGES ====================


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/results')
def results():
    return render_template('results.html')


@app.route('/dashboard')
def dashboard():
    if 'user_id' not in session:
        return redirect('/')
    return render_template('dashboard.html')


@app.route('/api/health')
def health():
    return jsonify({'status': 'running', 'demo_mode': DEMO_MODE})


# ==================== AUTH (OTP) ====================


@app.route('/api/auth/send-otp', methods=['POST'])
def send_otp():
    data = request.get_json(silent=True) or {}
    email = (data.get('email') or '').strip().lower()
    if not email or '@' not in email:
        return fail('Please enter a valid email')

    now = int(time.time())
    conn = get_db()
    row = conn.execute('SELECT sent_at FROM otp_store WHERE email = ?', (email,)).fetchone()
    if row and now - row['sent_at'] < OTP_RESEND_COOLDOWN:
        wait = OTP_RESEND_COOLDOWN - (now - row['sent_at'])
        conn.close()
        return fail(f'Please wait {wait}s before requesting a new OTP', 429)

    otp = ''.join(secrets.choice('0123456789') for _ in range(OTP_LENGTH))
    conn.execute(
        'INSERT OR REPLACE INTO otp_store (email, otp, sent_at, expires_at, attempts) VALUES (?, ?, ?, ?, 0)',
        (email, otp, now, now + OTP_TTL_SECONDS))
    conn.commit()
    conn.close()

    print(f'\n[BloodBridge] OTP for {email}: {otp}\n')
    resp = {'success': True, 'message': 'OTP generated', 'email': email,
            'resend_after': OTP_RESEND_COOLDOWN, 'demo_mode': DEMO_MODE}
    if DEMO_MODE:
        resp['demo_otp'] = otp  # never returned when DEMO_MODE=0
    return jsonify(resp)


@app.route('/api/auth/verify-otp', methods=['POST'])
def verify_otp():
    data = request.get_json(silent=True) or {}
    email = (data.get('email') or '').strip().lower()
    otp = (data.get('otp') or '').strip()
    user_type = data.get('user_type', 'donor')
    if not email or not otp:
        return fail('Email and OTP are required')

    conn = get_db()
    rec = conn.execute('SELECT * FROM otp_store WHERE email = ?', (email,)).fetchone()
    if not rec:
        conn.close()
        return fail('No OTP found. Please request a new one.')
    if rec['expires_at'] < int(time.time()):
        conn.execute('DELETE FROM otp_store WHERE email = ?', (email,))
        conn.commit(); conn.close()
        return fail('OTP expired. Please request a new one.')
    if rec['attempts'] >= OTP_MAX_ATTEMPTS:
        conn.execute('DELETE FROM otp_store WHERE email = ?', (email,))
        conn.commit(); conn.close()
        return fail('Too many wrong attempts. Please request a new OTP.', 429)
    if not secrets.compare_digest(rec['otp'], otp):
        conn.execute('UPDATE otp_store SET attempts = attempts + 1 WHERE email = ?', (email,))
        conn.commit(); conn.close()
        left = OTP_MAX_ATTEMPTS - rec['attempts'] - 1
        return fail(f'Incorrect OTP. {left} attempt(s) left.')

    conn.execute('DELETE FROM otp_store WHERE email = ?', (email,))
    user = conn.execute('SELECT id FROM donors WHERE email = ?', (email,)).fetchone()
    conn.commit(); conn.close()

    session['verified_email'] = email  # proves the email was OTP-verified (needed to register)
    if user:
        session.update(user_id=user['id'], user_email=email, user_type=user_type)
        return jsonify({'success': True, 'message': 'Login successful', 'user_id': user['id'], 'is_new': False})
    return jsonify({'success': True, 'message': 'Email verified. Complete your profile.', 'is_new': True})


@app.route('/api/auth/register', methods=['POST'])
def register():
    data = request.get_json(silent=True) or {}
    email = (data.get('email') or '').strip().lower()
    if session.get('verified_email') != email:
        return fail('Please verify your email with an OTP first', 403)

    name = (data.get('name') or '').strip()
    blood = (data.get('blood_group') or '').strip().upper()
    location = (data.get('location') or '').strip()
    contact = (data.get('contact_number') or '').strip()
    if not all([name, blood, location, contact]):
        return fail('All fields are required')
    if blood not in BLOOD_GROUPS:
        return fail('Invalid blood group')
    try:
        lat = float(data.get('latitude') or 0)
        lon = float(data.get('longitude') or 0)
    except ValueError:
        return fail('Invalid coordinates')

    conn = get_db()
    if conn.execute('SELECT 1 FROM donors WHERE email = ?', (email,)).fetchone():
        conn.close()
        return fail('User already registered')
    cur = conn.execute(
        '''INSERT INTO donors (email, password, name, blood_group, location, contact_number, latitude, longitude, user_type)
           VALUES (?, '', ?, ?, ?, ?, ?, ?, ?)''',
        (email, name, blood, location, contact, lat, lon, data.get('user_type', 'donor')))
    conn.commit()
    uid = cur.lastrowid
    conn.close()
    session.update(user_id=uid, user_email=email, user_type=data.get('user_type', 'donor'))
    return jsonify({'success': True, 'message': 'Registration successful', 'user_id': uid})


@app.route('/api/auth/logout', methods=['POST'])
def logout():
    session.clear()
    return jsonify({'success': True})


@app.route('/api/auth/profile')
@login_required
def profile():
    conn = get_db()
    user = conn.execute('SELECT * FROM donors WHERE id = ?', (session['user_id'],)).fetchone()
    conn.close()
    if not user:
        session.clear()
        return fail('User not found', 404)
    out = dict(user)
    out.pop('password', None)
    return jsonify({'success': True, 'user': out})


# ==================== DONOR SEARCH ====================

DONORS_WITH_LAST_DONATION = '''
    SELECT d.*, (SELECT MAX(donated_on) FROM donations WHERE donor_id = d.id) AS last_donation
    FROM donors d'''


@app.route('/api/donors/search', methods=['POST'])
def search_donors():
    data = request.get_json(silent=True) or {}
    blood = (data.get('blood_group') or '').strip().upper()
    location = (data.get('location') or '').strip()
    try:
        lat = float(data.get('latitude') or 0)
        lon = float(data.get('longitude') or 0)
    except ValueError:
        lat = lon = 0

    conn = get_db()
    rows = conn.execute(DONORS_WITH_LAST_DONATION + ' WHERE d.id != ?', (session.get('user_id', -1),)).fetchall()
    conn.close()

    donors = []
    for r in rows:
        d = dict(r)
        eligible, days_left, _ = eligibility(d['last_donation'])
        # NEW: a donor still inside the 90-day cooldown is treated as unavailable
        d['availability'] = int(bool(d['availability']) and eligible)
        d['eligible_in_days'] = days_left
        donors.append(d)

    by_blood = linear_search_by_blood_compatible(donors, blood)
    by_location = linear_search_by_location(by_blood, location) or by_blood  # fall back if spelling differs
    if not by_location:
        return jsonify({'success': True, 'donors': [], 'message': f'No compatible donors for {blood}'})

    best = greedy_donor_selection(bubble_sort_by_availability(by_location), lat, lon)
    result = [{
        'id': d['id'], 'name': d['name'], 'blood_group': d['blood_group'], 'location': d['location'],
        'availability': bool(d['availability']), 'eligible_in_days': d['eligible_in_days'],
        'contact_number': d['contact_number'], 'email': d['email'],
        'latitude': d['latitude'], 'longitude': d['longitude'],
        'distance': 0 if d['distance'] == float('inf') else round(d['distance'], 2),
    } for d in best]
    return jsonify({'success': True, 'donors': result, 'total_results': len(result),
                    'algorithms_used': ['Linear Search (blood)', 'Linear Search (location)',
                                        'Bubble Sort (availability)', 'Greedy (distance)']})


@app.route('/api/stats')
def stats():
    """Public, non-sensitive counters for the home page."""
    conn = get_db()
    total = conn.execute('SELECT COUNT(*) FROM donors').fetchone()[0]
    donations = conn.execute('SELECT COALESCE(SUM(units),0) FROM donations').fetchone()[0]
    open_req = conn.execute("SELECT COUNT(*) FROM blood_requests WHERE status='open'").fetchone()[0]
    rows = conn.execute(DONORS_WITH_LAST_DONATION).fetchall()
    conn.close()
    available = sum(1 for r in rows if r['availability'] and eligibility(r['last_donation'])[0])
    return jsonify({'success': True, 'donors': total, 'available': available,
                    'donations': donations, 'open_requests': open_req})


@app.route('/api/contact/request', methods=['POST'])
def contact_donor():
    data = request.get_json(silent=True) or {}
    conn = get_db()
    conn.execute('INSERT INTO contact_history (receiver_id, donor_id) VALUES (?, ?)',
                 (session.get('user_id'), data.get('donor_id')))
    conn.commit(); conn.close()
    return jsonify({'success': True})


@app.route('/api/donor/availability', methods=['PUT'])
@login_required
def update_availability():
    value = 1 if (request.get_json(silent=True) or {}).get('availability', True) else 0
    conn = get_db()
    conn.execute('UPDATE donors SET availability = ?, last_updated = CURRENT_TIMESTAMP WHERE id = ?',
                 (value, session['user_id']))
    conn.commit(); conn.close()
    return jsonify({'success': True, 'availability': bool(value)})


# ==================== NEW: DONATION TRACKER ====================


@app.route('/api/donations', methods=['GET'])
@login_required
def list_donations():
    conn = get_db()
    rows = conn.execute('SELECT id, donated_on, units, hospital FROM donations WHERE donor_id = ? '
                        'ORDER BY donated_on DESC', (session['user_id'],)).fetchall()
    answered = conn.execute('SELECT COUNT(*) FROM request_responses WHERE donor_id = ?',
                            (session['user_id'],)).fetchone()[0]
    conn.close()
    items = [dict(r) for r in rows]
    eligible, days_left, next_date = eligibility(items[0]['donated_on'] if items else None)
    total_units = sum(i['units'] for i in items)
    return jsonify({
        'success': True, 'donations': items,
        'eligible': eligible, 'days_left': days_left, 'next_eligible_date': next_date,
        'gap_days': DONATION_GAP_DAYS,
        'stats': {'donations': len(items), 'units': total_units,
                  'lives_impacted': total_units * 3,  # 1 donation can help up to 3 patients
                  'requests_answered': answered}})


@app.route('/api/donations', methods=['POST'])
@login_required
def add_donation():
    data = request.get_json(silent=True) or {}
    try:
        day = parse_day(data.get('donated_on') or date.today().isoformat())
        units = max(1, min(int(data.get('units') or 1), 2))
    except ValueError:
        return fail('Invalid date or units')
    if day > date.today():
        return fail('Donation date cannot be in the future')

    conn = get_db()
    last = conn.execute('SELECT MAX(donated_on) FROM donations WHERE donor_id = ?', (session['user_id'],)).fetchone()[0]
    if last and abs((day - parse_day(last)).days) < DONATION_GAP_DAYS:
        conn.close()
        return fail(f'Donations must be at least {DONATION_GAP_DAYS} days apart (last: {last})')
    conn.execute('INSERT INTO donations (donor_id, donated_on, units, hospital) VALUES (?, ?, ?, ?)',
                 (session['user_id'], day.isoformat(), units, (data.get('hospital') or '').strip()))
    conn.commit(); conn.close()
    return jsonify({'success': True, 'message': 'Donation recorded. Thank you!'})


# ==================== NEW: EMERGENCY REQUEST BOARD ====================


@app.route('/api/requests', methods=['POST'])
@login_required
def create_request():
    data = request.get_json(silent=True) or {}
    blood = (data.get('blood_group') or '').upper()
    urgency = data.get('urgency', 'urgent')
    fields = {k: (data.get(k) or '').strip() for k in ('patient_name', 'hospital', 'location', 'contact_number')}
    try:
        units = max(1, min(int(data.get('units') or 1), 10))
    except ValueError:
        return fail('Units must be a number')
    if blood not in BLOOD_GROUPS or urgency not in URGENCY_RANK or not all(fields.values()):
        return fail('Please fill in all fields correctly')

    conn = get_db()
    cur = conn.execute(
        '''INSERT INTO blood_requests (requester_id, patient_name, blood_group, units, hospital, location,
           contact_number, urgency) VALUES (?, ?, ?, ?, ?, ?, ?, ?)''',
        (session['user_id'], fields['patient_name'], blood, units, fields['hospital'],
         fields['location'], fields['contact_number'], urgency))
    conn.commit()
    req_id = cur.lastrowid
    # how many donors could be notified right now (compatible + same city)
    donors = [dict(r) for r in conn.execute('SELECT * FROM donors WHERE id != ?', (session['user_id'],))]
    conn.close()
    matches = linear_search_by_location(linear_search_by_blood_compatible(donors, blood), fields['location'])
    return jsonify({'success': True, 'id': req_id, 'matching_donors': len(matches),
                    'message': 'Emergency request posted'})


@app.route('/api/requests/mine')
@login_required
def my_requests():
    conn = get_db()
    reqs = [dict(r) for r in conn.execute(
        'SELECT * FROM blood_requests WHERE requester_id = ? ORDER BY id DESC', (session['user_id'],))]
    for r in reqs:
        r['responders'] = [dict(x) for x in conn.execute(
            '''SELECT d.name, d.blood_group, d.contact_number, d.location, rr.created_at
               FROM request_responses rr JOIN donors d ON d.id = rr.donor_id
               WHERE rr.request_id = ? ORDER BY rr.id''', (r['id'],))]
    conn.close()
    return jsonify({'success': True, 'requests': reqs})


@app.route('/api/requests/matching')
@login_required
def matching_requests():
    """Open requests this donor's blood group can fill, most urgent first, then nearest city match."""
    conn = get_db()
    me = conn.execute('SELECT * FROM donors WHERE id = ?', (session['user_id'],)).fetchone()
    rows = [dict(r) for r in conn.execute(
        "SELECT * FROM blood_requests WHERE status = 'open' AND requester_id != ?", (session['user_id'],))]
    mine = {r[0] for r in conn.execute('SELECT request_id FROM request_responses WHERE donor_id = ?',
                                       (session['user_id'],))}
    conn.close()

    out = []
    for r in rows:
        if me['blood_group'] not in BLOOD_COMPATIBILITY.get(r['blood_group'], []):
            continue
        r['same_city'] = me['location'].lower() in r['location'].lower() or r['location'].lower() in me['location'].lower()
        r['responded'] = r['id'] in mine
        out.append(r)
    out.sort(key=lambda r: (URGENCY_RANK[r['urgency']], not r['same_city'], -r['id']))
    return jsonify({'success': True, 'requests': out})


@app.route('/api/requests/<int:req_id>/respond', methods=['POST'])
@login_required
def respond_request(req_id):
    conn = get_db()
    req = conn.execute("SELECT * FROM blood_requests WHERE id = ? AND status = 'open'", (req_id,)).fetchone()
    me = conn.execute('SELECT * FROM donors WHERE id = ?', (session['user_id'],)).fetchone()
    if not req:
        conn.close(); return fail('Request is no longer open', 404)
    if me['blood_group'] not in BLOOD_COMPATIBILITY.get(req['blood_group'], []):
        conn.close(); return fail('Your blood group is not compatible with this request', 403)
    last = conn.execute('SELECT MAX(donated_on) FROM donations WHERE donor_id = ?', (me['id'],)).fetchone()[0]
    eligible, days_left, _ = eligibility(last)
    if not eligible:
        conn.close(); return fail(f'You can donate again in {days_left} day(s)')
    conn.execute('INSERT OR IGNORE INTO request_responses (request_id, donor_id) VALUES (?, ?)', (req_id, me['id']))
    conn.commit(); conn.close()
    return jsonify({'success': True, 'message': 'Thank you! The requester can now see your contact details.',
                    'contact_number': req['contact_number'], 'hospital': req['hospital']})


@app.route('/api/requests/<int:req_id>/fulfill', methods=['POST'])
@login_required
def fulfill_request(req_id):
    conn = get_db()
    cur = conn.execute("UPDATE blood_requests SET status = 'fulfilled' WHERE id = ? AND requester_id = ?",
                       (req_id, session['user_id']))
    conn.commit(); conn.close()
    if cur.rowcount == 0:
        return fail('Request not found', 404)
    return jsonify({'success': True, 'message': 'Marked as fulfilled'})


@app.errorhandler(404)
def not_found(_):
    if request.path.startswith('/api/'):
        return fail('Endpoint not found', 404)
    return redirect('/')


if __name__ == '__main__':
    init_db()
    print('\n' + '=' * 60)
    print('BloodBridge running -> http://127.0.0.1:5000')
    print('DEMO MODE: OTPs are printed here and shown on screen' if DEMO_MODE else 'PRODUCTION MODE')
    print('=' * 60 + '\n')
    app.run(debug=True, host='0.0.0.0', port=5000)
