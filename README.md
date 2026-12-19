# 🩸 BloodBridge - Blood Donor Matching Platform

Flask + SQLite web app that connects blood receivers with nearby compatible donors.

## Features
- **Email OTP login** (demo mode - no Gmail/SMTP needed): 6-digit OTP, 10-min expiry, 30-s resend cooldown, max 5 attempts
- **DAA-based donor search**: linear search (blood compatibility + location), bubble sort (availability), greedy nearest-donor selection (Haversine)
- **Emergency Request Board** *(new)*: receivers post urgent requests; compatible donors see them by urgency and city, and offer help with one click
- **Donation Tracker + 90-day eligibility** *(new)*: donors log donations; they are auto-marked unavailable during the cooldown, and impact stats are computed from real data
- **Live stats** on the home page, map view with real route distance/ETA (Leaflet + OSRM)

## Run
```bash
pip install -r requirements.txt
python app.py          # open http://127.0.0.1:5000
```
The OTP is shown on screen and printed in the terminal (`DEMO_MODE=1`, default).
Set `DEMO_MODE=0` and `SECRET_KEY=<random string>` for production (then plug an SMS/email sender into `send_otp`).

## Structure
```
app.py            routes, OTP auth, algorithms, new features
static/           styles.css, main.js
templates/        index.html, dashboard.html, results.html
bloodbridge.db    SQLite (tables auto-created)
```

## API (main endpoints)
| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/auth/send-otp, /verify-otp, /register, /logout | OTP auth |
| POST | /api/donors/search | Compatible donor search |
| GET/POST | /api/donations | Donation log + eligibility |
| POST | /api/requests | Post emergency request |
| GET | /api/requests/mine, /matching | Receiver's requests / donor's matching requests |
| POST | /api/requests/<id>/respond, /fulfill | Offer help / close request |
| GET | /api/stats | Public counters |
