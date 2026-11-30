"""Unit tests for the explainable risk engine (CivilEngRiskModel + RulesV1RiskModel)."""

from app.services.risk import (
    CivilEngRiskModel,
    RiskInput,
    RulesV1RiskModel,
    generate_risk_grid,
    score_to_level,
)


def test_score_to_level_boundaries():
    assert score_to_level(0.0) == "LOW"
    assert score_to_level(24.9) == "LOW"
    assert score_to_level(25.0) == "MODERATE"
    assert score_to_level(49.9) == "MODERATE"
    assert score_to_level(50.0) == "HIGH"
    assert score_to_level(69.9) == "HIGH"
    assert score_to_level(70.0) == "VERY_HIGH"
    assert score_to_level(84.9) == "VERY_HIGH"
    assert score_to_level(85.0) == "EXTREME"
    assert score_to_level(100.0) == "EXTREME"


def test_rules_v1_low_risk_monsoon():
    model = RulesV1RiskModel()
    pred = model.predict(
        RiskInput(
            temperature_c=16.0,
            humidity_pct=82.0,
            wind_speed_ms=1.0,
            days_since_rain=0.0,
            soil_moisture=0.40,
            slope_deg=5.0,
            month=7,  # Monsoon
        )
    )
    assert pred.model == "rules-v1"
    assert pred.level == "LOW"
    assert pred.score < 25.0
    assert len(pred.factors) >= 7


def test_rules_v1_moderate_and_high_and_extreme():
    model = RulesV1RiskModel()

    mod = model.predict(
        RiskInput(
            temperature_c=26.0,
            humidity_pct=55.0,
            wind_speed_ms=3.0,
            days_since_rain=3.0,
            soil_moisture=0.25,
            slope_deg=15.0,
            month=1,
        )
    )
    assert mod.level == "MODERATE"

    high = model.predict(
        RiskInput(
            temperature_c=33.0,
            humidity_pct=35.0,
            wind_speed_ms=7.0,
            days_since_rain=6.0,
            soil_moisture=0.15,
            slope_deg=25.0,
            month=4,
        )
    )
    assert high.level in ("HIGH", "VERY_HIGH")

    extreme = model.predict(
        RiskInput(
            temperature_c=41.0,
            humidity_pct=15.0,
            wind_speed_ms=15.0,
            days_since_rain=12.0,
            soil_moisture=0.05,
            slope_deg=40.0,
            month=4,
        )
    )
    assert extreme.level == "EXTREME"
    assert extreme.score >= 85.0


def test_confirmed_detection_override_forces_at_least_very_high():
    model = RulesV1RiskModel()
    pred = model.predict(
        RiskInput(
            temperature_c=15.0,
            humidity_pct=85.0,
            wind_speed_ms=0.5,
            days_since_rain=0.0,
            soil_moisture=0.45,
            slope_deg=0.0,
            month=8,
            confirmed_detection_15m=True,
        )
    )
    assert pred.level in ("VERY_HIGH", "EXTREME")
    assert pred.score >= 70.0
    assert any(f.name == "confirmed_detection_override" for f in pred.factors)


def test_hotspot_within_3km_override_forces_at_least_very_high():
    model = RulesV1RiskModel()
    pred = model.predict(
        RiskInput(
            temperature_c=15.0,
            humidity_pct=85.0,
            wind_speed_ms=0.5,
            days_since_rain=0.0,
            soil_moisture=0.45,
            slope_deg=0.0,
            month=8,
            firms_hotspots_10km=1,
            min_hotspot_distance_km=2.1,
        )
    )
    assert pred.level in ("VERY_HIGH", "EXTREME")
    assert pred.score >= 70.0
    assert any(f.name == "firms_hotspot_within_3km" for f in pred.factors)


def test_risk_grid_geojson():
    class DummySite:
        lat = 27.55
        lon = 84.33
        current_risk_score = 62.0

    grid = generate_risk_grid(84.30, 27.52, 84.36, 27.58, [DummySite()])
    assert grid["type"] == "FeatureCollection"
    assert len(grid["features"]) > 0
    feat = grid["features"][0]
    assert feat["geometry"]["type"] == "Polygon"
    assert "score" in feat["properties"]
    assert "level" in feat["properties"]


def test_civil_eng_model_pre_fire_vs_is_real_fire_gate():
    model = CivilEngRiskModel()
    assert model.model_name == "civil-eng-v1"

    # Case 1: Steep dry slope, no real fire yet (is_real_fire=False)
    pre_fire = model.predict(
        RiskInput(
            temperature_c=28.0,
            humidity_pct=48.0,
            wind_speed_ms=4.5,
            days_since_rain=5.0,
            soil_moisture=0.22,
            slope_deg=32.0,
            month=4,
            is_real_fire=False,
        )
    )
    factor_names = {f.name: f.value for f in pre_fire.factors}
    assert pre_fire.model == "civil-eng-v1"
    assert factor_names["is_real_fire_gate"] is False
    assert factor_names["vpd_kpa"] > 1.5
    assert factor_names["slope_factor_phi_s"] > 1.5
    assert pre_fire.score < 85.0

    # Case 2: Same conditions, but vision confirms real fire (is_real_fire=True)
    active_fire = model.predict(
        RiskInput(
            temperature_c=28.0,
            humidity_pct=48.0,
            wind_speed_ms=4.5,
            days_since_rain=5.0,
            soil_moisture=0.22,
            slope_deg=32.0,
            month=4,
            is_real_fire=True,
        )
    )
    active_names = {f.name: f.value for f in active_fire.factors}
    assert active_names["is_real_fire_gate"] is True
    assert "fireline_intensity_kwm" in active_names
    assert active_fire.score >= 75.0
    assert active_fire.level in ("VERY_HIGH", "EXTREME")
    assert active_fire.score > pre_fire.score
