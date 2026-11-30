"""FUTURE: Baseline ML training script skeleton for FireGuard Nexus (LightGBM / XGBoost).

This script is a documented skeleton for replacing `rules-v1` with a trained model
behind the `RiskModel` interface (`app/services/risk.py`). It does NOT ship fake
training results.

Required Historical Dataset (CSV / Parquet):
-------------------------------------------
1. Target label:
   - `fire_occurred_24h` (0/1) derived from NASA FIRMS VIIRS/MODIS archive (2018-2025)
     spatially joined within 5 km of Nepal forest sites & grid cells.
2. Meteorological & Fuel Features (from Open-Meteo Historical Archive / ERA5-Land):
   - `temperature_c` (daily max & 14:00 local)
   - `humidity_pct` (daily min & 14:00 local)
   - `wind_speed_ms` (10m wind speed)
   - `days_since_rain` (days since >= 2mm precipitation)
   - `precip_7d_mm`, `precip_30d_mm`
   - `soil_moisture` (0-7cm)
3. Topographic & Ecological Features:
   - `elevation_m`, `slope_deg`, `aspect_deg` (SRTM DEM)
   - `ndvi` / `ndwi` (Sentinel-2 10m vegetation dryness index)
   - `month` (Nepal fire season: Mar-May peak, Nov-Feb dry bump)

Next Steps:
-----------
1. Export joined training table to `data/nepal_fire_training.parquet`.
2. Split by year (e.g. train 2018-2023, val 2024, test 2025) to avoid temporal leakage.
3. Train LightGBM / XGBoost classifier with class weighting (`scale_pos_weight`).
4. Calibrate probabilities to 0-100 risk score and export SHAP feature contributions.
5. Implement `LightGbmRiskModel(RiskModel)` in `app/services/risk.py` with `model_name = "lgbm-nepal-v1"`.
"""

from pathlib import Path


def main() -> None:
    dataset_path = Path("data/nepal_fire_training.parquet")
    if not dataset_path.exists():
        print(
            f"[train_baseline] Dataset not found at {dataset_path}. "
            "See docstring and docs/ROADMAP.md Section C for data preparation steps."
        )
        return
    print("[train_baseline] Ready to load dataset and train LightGBM/XGBoost model.")


if __name__ == "__main__":
    main()
