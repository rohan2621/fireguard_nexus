"""Database seeding: 30 Nepal forest sites, 10 simulated devices, 16 authorities, admin user."""

from datetime import datetime, timedelta, timezone
import bcrypt
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db.models import Authority, Device, RiskSnapshot, Site, Telemetry, User
from app.logging_config import get_logger

logger = get_logger(__name__)

# 30 real-coordinate forest monitoring sites across Nepal's Terai, Mid-Hills, and High Mountains
SEED_SITES = [
    ("site-chitwan-kasara", "Chitwan National Park - Kasara", "Chitwan", "Bagmati", 27.5535, 84.3364, 180.0, 6.0, "hybrid"),
    ("site-chitwan-sauraha", "Chitwan Buffer Zone - Sauraha", "Chitwan", "Bagmati", 27.5811, 84.4956, 175.0, 5.0, "hybrid"),
    ("site-chitwan-madi", "Chitwan - Madi Valley Forest", "Chitwan", "Bagmati", 27.4480, 84.3120, 210.0, 14.0, "hybrid"),
    ("site-parsa-amlekhganj", "Parsa National Park - Amlekhganj", "Bara", "Madhesh", 27.2850, 84.9960, 310.0, 12.0, "hybrid"),
    ("site-parsa-rambhori", "Parsa - Rambhori Bhata", "Parsa", "Madhesh", 27.3210, 84.8420, 260.0, 10.0, "satellite"),
    ("site-bardiya-thakurdwara", "Bardiya National Park - Thakurdwara", "Bardiya", "Lumbini", 28.4550, 81.2510, 195.0, 4.0, "hybrid"),
    ("site-bardiya-chisapani", "Bardiya - Karnali Chisapani", "Bardiya", "Lumbini", 28.6410, 81.2810, 340.0, 22.0, "hybrid"),
    ("site-shuklaphanta-core", "Shuklaphanta National Park", "Kanchanpur", "Sudurpashchim", 28.8420, 80.2210, 170.0, 3.0, "satellite"),
    ("site-banke-kohalpur", "Banke National Park - Kohalpur", "Banke", "Lumbini", 28.2040, 81.7710, 220.0, 8.0, "hybrid"),
    ("site-shivapuri-panimuhan", "Shivapuri Nagarjun - Panimuhan", "Kathmandu", "Bagmati", 27.8040, 85.3710, 1780.0, 28.0, "hybrid"),
    ("site-shivapuri-sundarijal", "Shivapuri - Sundarijal Ridge", "Kathmandu", "Bagmati", 27.7710, 85.4240, 1920.0, 31.0, "hybrid"),
    ("site-phulchoki-godawari", "Phulchoki Forest - Godawari", "Lalitpur", "Bagmati", 27.5890, 85.3980, 2150.0, 34.0, "hybrid"),
    ("site-nagarjun-jamacho", "Nagarjun Forest - Jamacho", "Kathmandu", "Bagmati", 27.7470, 85.2650, 1850.0, 29.0, "satellite"),
    ("site-langtang-dhunche", "Langtang National Park - Dhunche", "Rasuwa", "Bagmati", 28.1120, 85.2960, 2050.0, 36.0, "satellite"),
    ("site-langtang-syabrubesi", "Langtang - Syabrubesi Slope", "Rasuwa", "Bagmati", 28.1620, 85.3380, 1650.0, 38.0, "satellite"),
    ("site-annapurna-ghandruk", "Annapurna Conservation - Ghandruk", "Kaski", "Gandaki", 28.3770, 83.8090, 2010.0, 33.0, "satellite"),
    ("site-annapurna-pokhara", "Panchase Protected Forest", "Kaski", "Gandaki", 28.2150, 83.8120, 1680.0, 27.0, "hybrid"),
    ("site-makwanpur-hetauda", "Makwanpur - Hetauda Churia Hills", "Makwanpur", "Bagmati", 27.4290, 85.0320, 520.0, 19.0, "hybrid"),
    ("site-makwanpur-daman", "Makwanpur - Daman Pine Forest", "Makwanpur", "Bagmati", 27.6090, 85.0910, 2280.0, 30.0, "satellite"),
    ("site-sindhuli-marin", "Sindhuli - Marin Valley Sal Forest", "Sindhuli", "Bagmati", 27.2110, 85.7920, 410.0, 17.0, "satellite"),
    ("site-udayapur-triyuga", "Udayapur - Triyuga Churia Range", "Udayapur", "Koshi", 26.7920, 86.6990, 380.0, 16.0, "satellite"),
    ("site-ilam-maipokhari", "Ilam - Mai Pokhari Forest", "Ilam", "Koshi", 27.0070, 87.9290, 2120.0, 25.0, "satellite"),
    ("site-koshi-tappu", "Koshi Tappu Wildlife Reserve", "Sunsari", "Koshi", 26.6450, 87.0150, 85.0, 2.0, "satellite"),
    ("site-palpa-tansen", "Palpa - Shreenagar Pine Forest", "Palpa", "Lumbini", 27.8710, 83.5460, 1380.0, 26.0, "satellite"),
    ("site-dang-ghorahi", "Dang - Churia Community Forest", "Dang", "Lumbini", 28.0410, 82.4860, 680.0, 18.0, "satellite"),
    ("site-surkhet-kakrebihar", "Surkhet - Kakrebihar Protected Forest", "Surkhet", "Karnali", 28.5790, 81.6210, 720.0, 15.0, "satellite"),
    ("site-rara-mugu", "Rara National Park - Mugu", "Mugu", "Karnali", 29.5270, 82.0780, 2990.0, 24.0, "satellite"),
    ("site-dhorpatan-baglung", "Dhorpatan Hunting Reserve", "Baglung", "Gandaki", 28.4910, 83.0510, 2850.0, 32.0, "satellite"),
    ("site-khaptad-doti", "Khaptad National Park", "Doti", "Sudurpashchim", 29.3750, 81.1480, 3020.0, 21.0, "satellite"),
    ("site-sagarmatha-namche", "Sagarmatha Buffer - Namche Pine", "Solukhumbu", "Koshi", 27.8069, 86.7140, 3440.0, 35.0, "satellite"),
]

# Placeholder authorities across Nepal + main authority contact
SEED_AUTHORITIES = [
    ("Joel (Main Authority)", "forest_office", "+9779707189675", 27.5535, 84.3364, "Chitwan"),
    ("Division Forest Office Chitwan", "forest_office", "+977-9800000001", 27.6833, 84.4333, "Chitwan"),
    ("Bharatpur Fire Station", "fire_station", "+977-9800000002", 27.6780, 84.4350, "Chitwan"),
    ("Parsa National Park HQ", "forest_office", "+977-9800000003", 27.2780, 84.9910, "Bara"),
    ("Hetauda Fire Brigade", "fire_station", "+977-9800000004", 27.4280, 85.0330, "Makwanpur"),
    ("Shivapuri Ranger Post", "forest_office", "+977-9800000005", 27.7980, 85.3690, "Kathmandu"),
    ("Kathmandu Juddha Barun Yantra", "fire_station", "+977-9800000006", 27.7040, 85.3070, "Kathmandu"),
    ("Lalitpur Metropolitan Fire Station", "fire_station", "+977-9800000007", 27.6710, 85.3240, "Lalitpur"),
    ("Bardiya National Park HQ", "forest_office", "+977-9800000008", 28.4510, 81.2480, "Bardiya"),
    ("Nepalgunj Fire & Rescue", "fire_station", "+977-9800000009", 28.0500, 81.6167, "Banke"),
    ("Pokhara Fire Brigade", "fire_station", "+977-9800000010", 28.2096, 83.9856, "Kaski"),
    ("Division Forest Office Rasuwa", "forest_office", "+977-9800000011", 28.1100, 85.2940, "Rasuwa"),
    ("District Police Office Sindhuli", "police", "+977-9800000012", 27.2560, 85.9710, "Sindhuli"),
    ("Ilam Division Forest Office", "forest_office", "+977-9800000013", 26.9110, 87.9260, "Ilam"),
    ("Surkhet Fire Station", "fire_station", "+977-9800000014", 28.6000, 81.6170, "Surkhet"),
    ("Mahendranagar Fire & Police", "police", "+977-9800000015", 28.9640, 80.1770, "Kanchanpur"),
    ("Ward 4 Community Forest Post - Godawari", "ward_office", "+977-9800000016", 27.5950, 85.3880, "Lalitpur"),
]


async def seed_database(session: AsyncSession) -> None:
    """Idempotently seed 30 sites, 10 simulated devices, 16 authorities, baseline telemetry/risk, and admin user."""
    settings = get_settings()

    # 1. Admin user (admin / admin)
    existing_admin = (await session.execute(select(User).where(User.username == "admin"))).scalar_one_or_none()
    if not existing_admin:
        hashed = bcrypt.hashpw(b"admin", bcrypt.gensalt()).decode("utf-8")
        session.add(User(username="admin", hashed_password=hashed, role="admin", active=True))

    # 2. Sites (30)
    site_count = (await session.execute(select(func.count(Site.id)))).scalar_one()
    now = datetime.now(timezone.utc)
    if site_count == 0:
        for idx, (sid, name, district, province, lat, lon, elev, slope, mode) in enumerate(SEED_SITES):
            # Vary baseline risk slightly across sites so the dashboard looks realistic immediately
            base_score = float(18 + (idx * 3) % 35)
            level = "LOW" if base_score < 25 else ("MODERATE" if base_score < 50 else "HIGH")
            src = "sensor" if idx < 10 else "online"
            site = Site(
                id=sid,
                name=name,
                district=district,
                province=province,
                lat=lat,
                lon=lon,
                elevation_m=elev,
                slope_deg=slope,
                data_mode=mode,
                current_risk_score=base_score,
                current_risk_level=level,
                current_source=src,
            )
            session.add(site)

            # Seed an initial telemetry + risk snapshot so /history and /risk work immediately
            temp = 24.0 + (idx % 12) * 1.1
            hum = max(25.0, 68.0 - (idx % 10) * 3.5)
            wind = 2.0 + (idx % 6) * 1.2
            session.add(
                Telemetry(
                    site_id=sid,
                    device_id=f"sim-dev-{idx+1:02d}" if idx < 10 else None,
                    ts=now - timedelta(minutes=1),
                    source=src,
                    simulated=(idx < 10),
                    temperature_c=round(temp, 1),
                    humidity_pct=round(hum, 1),
                    wind_speed_ms=round(wind, 1),
                    wind_dir_deg=float((idx * 35) % 360),
                    precip_7d_mm=12.0 if idx % 3 == 0 else 2.5,
                    soil_moisture=0.26 if idx % 2 == 0 else 0.17,
                    battery_pct=92.0 if idx < 10 else None,
                    lat=lat,
                    lon=lon,
                )
            )
            session.add(
                RiskSnapshot(
                    site_id=sid,
                    score=base_score,
                    level=level,
                    factors=[
                        {"name": "temperature_c", "value": round(temp, 1), "contribution": round(base_score * 0.35, 1)},
                        {"name": "humidity_pct", "value": round(hum, 1), "contribution": round(base_score * 0.30, 1)},
                        {"name": "wind_speed_ms", "value": round(wind, 1), "contribution": round(base_score * 0.20, 1)},
                        {"name": "slope_deg", "value": slope, "contribution": round(base_score * 0.15, 1)},
                    ],
                    source=src,
                    model="rules-v1",
                )
            )

    # 3. 10 Simulated Devices (for the first 10 sites)
    dev_count = (await session.execute(select(func.count(Device.id)))).scalar_one()
    if dev_count == 0:
        for idx in range(10):
            sid, name, _, _, lat, lon, _, _, _ = SEED_SITES[idx]
            session.add(
                Device(
                    id=f"sim-dev-{idx+1:02d}",
                    site_id=sid,
                    name=f"Simulated ESP32 Node {idx+1:02d} ({name.split(' - ')[0]})",
                    api_key=settings.DEVICE_API_KEY,
                    simulated=True,
                    lat=lat,
                    lon=lon,
                    battery_pct=92.0 - idx,
                    last_seen_at=now - timedelta(seconds=10),
                )
            )

    # Ensure the exhibition Arduino Uno hardware node exists even on pre-seeded DBs
    arduino_dev = (await session.execute(select(Device).where(Device.id == "arduino-uno-exhibition"))).scalar_one_or_none()
    if not arduino_dev:
        session.add(
            Device(
                id="arduino-uno-exhibition",
                site_id="site-chitwan-kasara",
                name="Arduino Uno Exhibition Node (DHT + MQ-2)",
                api_key=settings.DEVICE_API_KEY,
                simulated=False,
                lat=27.5535,
                lon=84.3364,
                battery_pct=100.0,
                last_seen_at=None,
            )
        )

    # 4. Authorities (idempotently ensure main authority Joel exists even in pre-seeded DBs)
    auth_count = (await session.execute(select(func.count(Authority.id)))).scalar_one()
    if auth_count == 0:
        for name, atype, phone, lat, lon, district in SEED_AUTHORITIES:
            session.add(
                Authority(
                    name=name,
                    type=atype,
                    phone=phone,
                    lat=lat,
                    lon=lon,
                    district=district,
                    active=True,
                )
            )
    else:
        joel = (
            await session.execute(select(Authority).where(Authority.phone == "+9779707189675"))
        ).scalar_one_or_none()
        if joel is None:
            session.add(
                Authority(
                    name="Joel (Main Authority)",
                    type="forest_office",
                    phone="+9779707189675",
                    lat=27.5535,
                    lon=84.3364,
                    district="Chitwan",
                    active=True,
                )
            )

    await session.commit()
    logger.info("Database seed check complete", extra={"extra_data": {"sites": len(SEED_SITES), "authorities": len(SEED_AUTHORITIES)}})
