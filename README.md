# 🩸 BloodBridge

**Connect donors. Save lives. Instantly.**

BloodBridge is a full-stack web application that helps people in urgent need of blood find compatible donors nearby, and lets donors register, track their donations and respond to emergency requests.

> Built with Flask, SQLite and vanilla JavaScript. Demo-ready: no email or SMS account is needed to log in.

![Home page](screenshots/home.png)

---

## ✨ Features

### Authentication
- **Email OTP login/registration** (6-digit code, 10-minute expiry)
- 30-second resend cooldown and a maximum of 5 wrong attempts per OTP
- **Demo mode:** the OTP is shown on screen and printed in the terminal, so no Gmail/SMTP is required
- New users can register only after their email is OTP-verified
- Session-based authentication with protected routes

### For receivers (people who need blood)
- Search donors by blood group and location, with **blood-group compatibility** rules (e.g. an A+ patient can receive from A+, A-, O+, O-)
- Results as a **list or an interactive map** (Leaflet) with distance, estimated travel time and traffic hint
- **Emergency Request Board:** post a request with patient, blood group, units, hospital and urgency (critical / urgent / normal), then see which donors offered to help and contact them
- "Use my location" via browser GPS and reverse geocoding

### For donors
- Personal dashboard with profile, availability toggle and impact stats
- **Donation tracker:** log donations and view your history
- **90-day eligibility rule:** after a donation, the donor is automatically marked unavailable and shown as "Eligible in N days" in search results
- **Requests tab:** open requests that match your blood group, sorted by urgency and city, with one-click "I can donate"

### Home page
- Live statistics: registered donors, donors available now, units donated, open requests

---

## 🧠 Algorithms Used (DAA concepts)

| Step | Algorithm | Complexity |
|------|-----------|------------|
| Filter donors by compatible blood group | Linear search | O(n) |
| Filter donors by location (case-insensitive, partial match) | Linear search | O(n) |
| Put available donors first | Bubble sort | O(n²) |
| Pick the nearest donors | Greedy selection using the Haversine distance, sorted by distance | O(n log n) |

Blood compatibility is stored as a lookup table (receiver group → list of donor groups).

---

## 🛠️ Tech Stack

| Layer | Technology |
|-------|------------|
| Backend | Python 3, Flask |
| Database | SQLite |
| Frontend | HTML5, CSS3, vanilla JavaScript |
| Maps | Leaflet.js + OpenStreetMap tiles |
| Geocoding | Nominatim (OpenStreetMap) |
| Routing (optional) | OpenRouteService API |

---

## 📸 Screenshots

| Home | OTP verification |
|------|------------------|
| ![Home](screenshots/home.png) | ![OTP](screenshots/otp.png) |

| Emergency requests | Map view |
|--------------------|----------|
| ![Requests](screenshots/requests.png) | ![Map](screenshots/map.png) |

---

## 📁 Project Structure

```
bloodbridge/
├── app.py                 # Flask app: routes, OTP auth, algorithms, features
├── requirements.txt       # Python dependencies
├── README.md
├── .gitignore
├── static/
│   ├── styles.css         # All styling
│   └── main.js            # All frontend logic
└── templates/
    ├── index.html         # Home, OTP login, registration, receiver tools
    ├── dashboard.html     # Donor dashboard (profile, requests, history, settings)
    └── results.html       # Search results (list + map)
```

The SQLite database (`bloodbridge.db`) is created automatically on first run.

---

## 🚀 Getting Started

### Prerequisites
- Python 3.9 or newer
- pip

### Installation

```bash
# 1. Clone the repository
git clone https://github.com/YOUR-USERNAME/bloodbridge.git
cd bloodbridge

# 2. (Optional) create a virtual environment
python -m venv venv
venv\Scripts\activate          # Windows
# source venv/bin/activate     # macOS / Linux

# 3. Install dependencies
pip install -r requirements.txt

# 4. Run the app
python app.py
```

Open **http://127.0.0.1:5000** in your browser.

### Configuration (environment variables)

| Variable | Default | Purpose |
|----------|---------|---------|
| `DEMO_MODE` | `1` | `1` shows the OTP on screen and in the terminal. Set `0` for production. |
| `SECRET_KEY` | `dev-only-change-me` | Flask session secret. Set a long random string in production. |

PowerShell example:
```powershell
$env:SECRET_KEY = "a-long-random-string"
python app.py
```

### Optional: real road distance and travel time
Get a free key at https://openrouteservice.org and set `ORS_API_KEY` at the top of `static/main.js`. Without a key, the app falls back to straight-line (Haversine) distance and an estimated travel time. Never commit a real key to a public repository.

---

## 🧪 How to Try It

1. Open the app, click **Become a Donor**, enter an email and click **Send OTP**.
2. Type the code shown in the yellow demo banner and complete your profile.
3. Open a second browser window in incognito mode and register as a **receiver** with another email.
4. As the receiver, search for donors, or post an **Emergency Request**.
5. As the donor, open the **🚨 Requests** tab and click **I can donate**.
6. As the receiver, see the donor appear under **My Requests**.
7. As the donor, log a donation in the **History** tab and watch the 90-day eligibility bar update.

---

## 🔌 API Reference

| Method | Endpoint | Description | Auth |
|--------|----------|-------------|------|
| POST | `/api/auth/send-otp` | Generate an OTP for an email | No |
| POST | `/api/auth/verify-otp` | Verify OTP, log in or start registration | No |
| POST | `/api/auth/register` | Complete profile after OTP verification | OTP-verified |
| POST | `/api/auth/logout` | End the session | No |
| GET | `/api/auth/profile` | Current user's profile | Yes |
| POST | `/api/donors/search` | Search compatible donors | No |
| PUT | `/api/donor/availability` | Toggle availability | Yes |
| GET / POST | `/api/donations` | List or log donations, with eligibility status | Yes |
| POST | `/api/requests` | Post an emergency request | Yes |
| GET | `/api/requests/mine` | My requests with donors who offered help | Yes |
| GET | `/api/requests/matching` | Open requests matching my blood group | Yes |
| POST | `/api/requests/<id>/respond` | Offer to donate | Yes |
| POST | `/api/requests/<id>/fulfill` | Mark my request fulfilled | Yes |
| GET | `/api/stats` | Public counters for the home page | No |

Example:
```http
POST /api/donors/search
{"blood_group": "A+", "location": "Delhi", "latitude": 28.61, "longitude": 77.20}
```

---

## 🗄️ Database Schema

- **donors**: id, email, name, blood_group, location, latitude, longitude, contact_number, availability, user_type, created_at
- **otp_store**: email, otp, sent_at, expires_at, attempts
- **donations**: id, donor_id, donated_on, units, hospital
- **blood_requests**: id, requester_id, patient_name, blood_group, units, hospital, location, contact_number, urgency, status, created_at
- **request_responses**: id, request_id, donor_id (unique pair)
- **contact_history**, **search_history**: activity logs

---

## 🔒 Security Notes

- OTPs are generated with Python's `secrets` module, expire, and are limited to 5 attempts
- The OTP is returned to the browser **only** when `DEMO_MODE=1`
- All SQL uses parameterised queries; user content is HTML-escaped before rendering
- Registration is blocked until the email is OTP-verified
- Never commit `.env`, API keys or the database file

---

## 🌱 Production Checklist

- Set `DEMO_MODE=0` and connect a real email or SMS provider in `send_otp`
- Set a strong `SECRET_KEY`
- Run behind HTTPS with Gunicorn (`gunicorn app:app`) instead of the Flask dev server
- Move from SQLite to PostgreSQL for concurrent users

---

## 🔮 Future Improvements

- Real email/SMS OTP and push notifications for new requests
- Edit profile and delete account
- Admin dashboard and donor verification
- Blood bank / hospital directory
- Automated tests and CI

---

## 👤 Author

**Saanvi Sah**


---

## ⚠️ Disclaimer

This is a learning/portfolio project. It does not verify medical eligibility, and it is not a replacement for hospitals or licensed blood banks. In an emergency, contact your nearest hospital or blood bank.
