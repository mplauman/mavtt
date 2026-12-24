use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
};

use image::{GenericImageView, imageops::FilterType};
use serde_json::Value;
use tract_onnx::prelude::*;

const CONTRACT_NAME: &str = "hvj";
const DEFAULT_INFER_SIZE: usize = 512;
const DEFAULT_MIN_PITCH: usize = 8;
const DEFAULT_MAX_PITCH: usize = 256;
const DEFAULT_CONFIDENCE_THRESHOLD: f64 = 0.25;
const MAX_INFER_SIZE: usize = 4096;
const MAX_PITCH_LIMIT: usize = 4096;

type RunnableModel = Arc<TypedRunnableModel>;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct InferenceConfig {
    pub infer_size: usize,
    pub min_pitch: usize,
    pub max_pitch: usize,
    pub confidence_threshold: f64,
}

impl Default for InferenceConfig {
    fn default() -> Self {
        Self {
            infer_size: DEFAULT_INFER_SIZE,
            min_pitch: DEFAULT_MIN_PITCH,
            max_pitch: DEFAULT_MAX_PITCH,
            confidence_threshold: DEFAULT_CONFIDENCE_THRESHOLD,
        }
    }
}

pub struct GridEstimator {
    plan: RunnableModel,
    config: InferenceConfig,
}

#[derive(Debug, Clone, Copy)]
pub struct GridEstimate {
    pub transform: [f64; 9],
    pub confidence: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct SolverResult {
    pub dx: f64,
    pub dy: f64,
    pub ox: f64,
    pub oy: f64,
    pub confidence: f64,
    pub is_valid: bool,
}

impl GridEstimator {
    pub fn load_from_dir(models_dir: &Path) -> Option<Self> {
        let model_path = find_latest_model(models_dir)?;
        let config = load_bundle_config(&model_path);
        match load_onnx_plan(&model_path, config.infer_size) {
            Ok(plan) => {
                println!(
                    "loaded grid estimator {} (infer_size={})",
                    model_path.display(),
                    config.infer_size
                );
                Some(Self { plan, config })
            }
            Err(err) => {
                eprintln!(
                    "failed to load grid estimator {}: {err:#}",
                    model_path.display()
                );
                None
            }
        }
    }

    pub fn estimate(&self, image_bytes: &[u8]) -> Option<GridEstimate> {
        let img = image::load_from_memory(image_bytes).ok()?;
        let (orig_w, orig_h) = img.dimensions();
        if orig_w == 0 || orig_h == 0 {
            return None;
        }

        let infer_size = self.config.infer_size;
        let resized = img
            .resize_exact(infer_size as u32, infer_size as u32, FilterType::Triangle)
            .to_rgb8();
        let raw = resized.as_raw();
        let plane = infer_size * infer_size;
        let mut chw = vec![0.0_f32; 3 * plane];
        for i in 0..plane {
            let base = i * 3;
            chw[i] = f32::from(raw[base]) / 255.0;
            chw[plane + i] = f32::from(raw[base + 1]) / 255.0;
            chw[2 * plane + i] = f32::from(raw[base + 2]) / 255.0;
        }

        let input = tract_ndarray::Array4::from_shape_vec((1, 3, infer_size, infer_size), chw)
            .ok()?
            .into_tensor();

        let outputs = self.plan.run(tvec!(input.into())).ok()?;
        let hvj = outputs[0].to_plain_array_view::<f32>().ok()?;
        let hvj_slice = hvj.as_slice()?;
        if hvj_slice.len() != 3 * plane {
            return None;
        }

        let res = solve_hvj_with_config(hvj_slice, infer_size, infer_size, &self.config);
        if !res.is_valid {
            return None;
        }

        let sx = f64::from(orig_w) / (infer_size as f64);
        let sy = f64::from(orig_h) / (infer_size as f64);
        Some(GridEstimate {
            transform: [
                res.dx * sx,
                0.0,
                res.ox * sx,
                0.0,
                res.dy * sy,
                res.oy * sy,
                0.0,
                0.0,
                1.0,
            ],
            confidence: res.confidence,
        })
    }
}

fn load_onnx_plan(path: &Path, infer_size: usize) -> TractResult<RunnableModel> {
    let model = tract_onnx::onnx()
        // Dynamic-shape PyTorch exports stamp symbolic dims (e.g. "batch") into
        // value_info, which fail to unify against concrete input dim 1 during
        // inference unless ignored.
        .with_ignore_value_info(true)
        .model_for_path(path)?
        .with_input_fact(
            0,
            InferenceFact::dt_shape(f32::datum_type(), tvec!(1, 3, infer_size, infer_size)),
        )?
        .into_optimized()?
        .into_runnable()?;
    Ok(model)
}

fn load_bundle_config(model_path: &Path) -> InferenceConfig {
    let mut cfg = InferenceConfig::default();
    let Some(dir) = model_path.parent() else {
        return cfg;
    };
    let Ok(raw) = fs::read_to_string(dir.join("eval_metrics.json")) else {
        return cfg;
    };
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&raw) else {
        return cfg;
    };

    if let Some(v) = parse_bounded_usize(map.get("infer_size"), 32, MAX_INFER_SIZE) {
        cfg.infer_size = v;
    }
    if let Some(v) = parse_bounded_usize(map.get("min_pitch"), 2, MAX_PITCH_LIMIT) {
        cfg.min_pitch = v;
    }
    if let Some(v) = parse_bounded_usize(map.get("max_pitch"), cfg.min_pitch + 1, MAX_PITCH_LIMIT) {
        cfg.max_pitch = v;
    }
    if let Some(v) = map
        .get("confidence_threshold")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite() && (0.0..=1.0).contains(v))
    {
        cfg.confidence_threshold = v;
    }
    cfg
}

fn parse_bounded_usize(value: Option<&Value>, min: usize, max: usize) -> Option<usize> {
    let raw = value?.as_u64()?;
    let n = usize::try_from(raw).ok()?;
    (min..=max).contains(&n).then_some(n)
}

pub fn find_latest_model(models_dir: &Path) -> Option<PathBuf> {
    let contract_dir = models_dir.join(CONTRACT_NAME);
    let entries = fs::read_dir(contract_dir).ok()?;
    let mut dated: Vec<(String, PathBuf)> = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        if name.len() != 8 || !name.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let fp32 = path.join("grid_estimator.onnx");
        let int8 = path.join("grid_estimator.int8.onnx");
        if fp32.is_file() {
            dated.push((name.to_owned(), fp32));
        } else if int8.is_file() {
            dated.push((name.to_owned(), int8));
        }
    }

    dated.sort_by(|a, b| a.0.cmp(&b.0));
    dated.pop().map(|(_, p)| p)
}

#[cfg(test)]
pub fn solve_hvj(hvj: &[f32], width: usize, height: usize) -> SolverResult {
    solve_hvj_with_config(hvj, width, height, &InferenceConfig::default())
}

pub fn solve_hvj_with_config(
    hvj: &[f32],
    width: usize,
    height: usize,
    config: &InferenceConfig,
) -> SolverResult {
    let plane = width * height;
    let h_map = &hvj[0..plane];
    let v_map = &hvj[plane..2 * plane];
    let j_map = &hvj[2 * plane..3 * plane];

    let (dx, ox, conf_x) = solve_axis(
        v_map,
        j_map,
        width,
        height,
        true,
        config.min_pitch,
        config.max_pitch,
    );
    let (dy, oy, conf_y) = solve_axis(
        h_map,
        j_map,
        width,
        height,
        false,
        config.min_pitch,
        config.max_pitch,
    );
    let confidence = 0.5 * (conf_x + conf_y);

    SolverResult {
        dx,
        dy,
        ox,
        oy,
        confidence,
        is_valid: confidence >= config.confidence_threshold,
    }
}

fn solve_axis(
    line_map: &[f32],
    junc_map: &[f32],
    width: usize,
    height: usize,
    reduce_rows: bool,
    min_pitch: usize,
    max_pitch: usize,
) -> (f64, f64, f64) {
    let (len, other) = if reduce_rows {
        (width, height)
    } else {
        (height, width)
    };
    let mut p_line = vec![0.0_f64; len];
    let mut p_junc = vec![0.0_f64; len];

    for y in 0..height {
        let row = y * width;
        for x in 0..width {
            let idx = if reduce_rows { x } else { y };
            let lv = f64::from(line_map[row + x]);
            let jv = f64::from(junc_map[row + x]);
            if lv.is_finite() {
                p_line[idx] += lv;
            }
            if jv.is_finite() {
                p_junc[idx] += jv;
            }
        }
    }
    let inv_other = 1.0 / (other.max(1) as f64);
    for v in &mut p_line {
        *v *= inv_other;
    }
    for v in &mut p_junc {
        *v *= inv_other;
    }

    let line_max = p_line.iter().copied().fold(0.0_f64, f64::max);
    let junc_max = p_junc.iter().copied().fold(0.0_f64, f64::max);
    let j_scale = line_max / junc_max.max(1e-6);

    let profile: Vec<f64> = p_line
        .iter()
        .zip(&p_junc)
        .map(|(l, j)| 0.65 * l + 0.35 * j * j_scale)
        .collect();

    let max_lag = (max_pitch * 3).min(len / 2);
    let r_line = normalized_autocorr(&p_line, max_lag);
    let r_junc = normalized_autocorr(&p_junc, max_lag);

    let (pitch, ac_peak) = estimate_period(&r_line, &r_junc, min_pitch, max_pitch);
    let (phase, phase_prom) = estimate_phase(&profile, pitch);
    let energy = (line_max * 2.0).clamp(0.0, 1.0);
    let confidence = (ac_peak * phase_prom * energy).clamp(0.0, 1.0);

    (pitch, phase, confidence)
}

fn normalized_autocorr(profile: &[f64], max_lag: usize) -> Vec<f64> {
    let n = profile.len();
    let mean = profile.iter().sum::<f64>() / (n.max(1) as f64);
    let centered: Vec<f64> = profile.iter().map(|v| v - mean).collect();
    let var: f64 = centered.iter().map(|v| v * v).sum();
    if var < 1e-12 {
        return vec![0.0; max_lag + 1];
    }

    let var_per_sample = var / (n as f64);
    let mut out = vec![0.0; max_lag + 1];
    for (lag, slot) in out.iter_mut().enumerate() {
        let count = n - lag;
        let dot: f64 = centered[..count]
            .iter()
            .zip(&centered[lag..])
            .map(|(a, b)| a * b)
            .sum();
        *slot = (dot / (count as f64)) / var_per_sample;
    }
    out
}

fn estimate_period(
    r_line: &[f64],
    r_junc: &[f64],
    min_pitch: usize,
    max_pitch: usize,
) -> (f64, f64) {
    let n_lags = r_line.len();
    let r_comb: Vec<f64> = r_line
        .iter()
        .zip(r_junc)
        .map(|(l, j)| 0.6 * l + 0.4 * j)
        .collect();
    let hi = max_pitch.min(n_lags.saturating_sub(1));
    if hi <= min_pitch {
        return (min_pitch as f64, 0.0);
    }

    let mut best_score = f64::NEG_INFINITY;
    let mut best_lag = min_pitch;

    for d in min_pitch..=hi {
        let mut score = 0.55 * r_comb[d];
        if 2 * d < n_lags {
            score += 0.30 * r_comb[2 * d];
        }
        if 3 * d < n_lags {
            score += 0.15 * r_comb[3 * d];
        }

        let max_m = (d / min_pitch).max(2);
        let mut strongest_sub = f64::NEG_INFINITY;
        for m in 2..=max_m {
            let center = ((d as f64) / (m as f64)).round() as usize;
            if center < min_pitch {
                continue;
            }
            let lo_s = min_pitch.max(center.saturating_sub(1));
            let hi_s = hi.min(center + 1);
            for &val in &r_comb[lo_s..=hi_s] {
                if val > strongest_sub {
                    strongest_sub = val;
                }
            }
        }
        if strongest_sub > 0.55 * r_comb[d].max(1e-6) {
            score -= 0.6 * strongest_sub;
        }

        if score > best_score {
            best_score = score;
            best_lag = d;
        }
    }

    let pitch = subpixel_peak(&r_comb, best_lag);
    (pitch, r_comb[best_lag].max(0.0))
}

fn subpixel_peak(curve: &[f64], idx: usize) -> f64 {
    if idx == 0 || idx + 1 >= curve.len() {
        return idx as f64;
    }
    let y0 = curve[idx - 1];
    let y1 = curve[idx];
    let y2 = curve[idx + 1];
    let denom = y0 - 2.0 * y1 + y2;
    if denom.abs() < 1e-12 {
        return idx as f64;
    }
    let delta = (0.5 * (y0 - y2) / denom).clamp(-0.5, 0.5);
    (idx as f64) + delta
}

fn estimate_phase(profile: &[f64], pitch: f64) -> (f64, f64) {
    let sigma = 1.5_f64;
    let inv_two_sig2 = -0.5 / (sigma * sigma);
    let n_cand = ((pitch * 8.0).ceil() as usize).max(32);

    let mut scores = Vec::with_capacity(n_cand);
    let mut best_idx = 0;
    let mut best_score = f64::NEG_INFINITY;

    for c in 0..n_cand {
        let phase = pitch * (c as f64) / (n_cand as f64);
        let mut sum = 0.0;
        for (i, &val) in profile.iter().enumerate() {
            let x = (i as f64) + 0.5;
            let dist = (x - phase + 0.5 * pitch).rem_euclid(pitch) - 0.5 * pitch;
            sum += val * (inv_two_sig2 * dist * dist).exp();
        }
        if sum > best_score {
            best_score = sum;
            best_idx = c;
        }
        scores.push(sum);
    }

    let best_phase = (pitch * (best_idx as f64) / (n_cand as f64)).rem_euclid(pitch);
    scores.sort_by(f64::total_cmp);
    let median = scores[scores.len() / 2];
    let prominence = ((best_score - median) / best_score.max(1e-6)).clamp(0.0, 1.0);
    (best_phase, prominence)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic_hvj(width: usize, height: usize, dx: f64, dy: f64, ox: f64, oy: f64) -> Vec<f32> {
        let plane = width * height;
        let mut out = vec![0.0_f32; 3 * plane];
        let sigma = 1.5_f64;
        let inv = -0.5 / (sigma * sigma);

        for y in 0..height {
            let cy = (y as f64) + 0.5;
            let dh = (cy - oy + 0.5 * dy).rem_euclid(dy) - 0.5 * dy;
            let h_val = (inv * dh * dh).exp();
            for x in 0..width {
                let cx = (x as f64) + 0.5;
                let dv = (cx - ox + 0.5 * dx).rem_euclid(dx) - 0.5 * dx;
                let v_val = (inv * dv * dv).exp();
                let idx = y * width + x;
                out[idx] = h_val as f32;
                out[plane + idx] = v_val as f32;
                out[2 * plane + idx] = (h_val * v_val) as f32;
            }
        }
        out
    }

    #[test]
    fn find_latest_model_picks_newest_dated_directory() {
        let tmp = std::env::temp_dir().join(format!("mavtt-model-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let hvj = tmp.join("hvj");
        fs::create_dir_all(hvj.join("20261201")).unwrap();
        fs::create_dir_all(hvj.join("20261221")).unwrap();
        fs::create_dir_all(hvj.join("not-a-date")).unwrap();
        fs::write(hvj.join("20261201/grid_estimator.onnx"), b"old").unwrap();
        fs::write(hvj.join("20261221/grid_estimator.onnx"), b"new").unwrap();
        fs::write(hvj.join("not-a-date/grid_estimator.onnx"), b"bad").unwrap();

        let found = find_latest_model(&tmp).unwrap();
        assert_eq!(found, hvj.join("20261221/grid_estimator.onnx"));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn solve_hvj_recovers_subpixel_grid_and_rejects_blank() {
        let hvj = synthetic_hvj(512, 512, 42.3, 37.6, 11.4, 23.8);
        let res = solve_hvj(&hvj, 512, 512);
        assert!(res.is_valid);
        assert!((res.dx - 42.3).abs() < 0.2);
        assert!((res.dy - 37.6).abs() < 0.2);
        assert!((res.ox - 11.4).abs() < 0.3);
        assert!((res.oy - 23.8).abs() < 0.3);

        let blank = vec![0.0_f32; 3 * 256 * 256];
        let res_blank = solve_hvj(&blank, 256, 256);
        assert!(!res_blank.is_valid);
    }

    #[test]
    fn bundle_config_reads_eval_metrics_and_falls_back_to_defaults() {
        let dir = std::env::temp_dir().join(format!("mavtt-bundle-config-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let bundle = dir.join("hvj/20261221");
        fs::create_dir_all(&bundle).unwrap();
        let model = bundle.join("grid_estimator.int8.onnx");
        fs::write(&model, b"onnx").unwrap();

        assert_eq!(load_bundle_config(&model), InferenceConfig::default());

        fs::write(
            bundle.join("eval_metrics.json"),
            r#"{
  "model_version": "hvj-20261221",
  "infer_size": 768,
  "min_pitch": 12,
  "max_pitch": 384,
  "confidence_threshold": 0.35
}"#,
        )
        .unwrap();
        assert_eq!(
            load_bundle_config(&model),
            InferenceConfig {
                infer_size: 768,
                min_pitch: 12,
                max_pitch: 384,
                confidence_threshold: 0.35,
            }
        );

        let _ = fs::remove_dir_all(&dir);
    }

    fn load_config_from_json(name: &str, json: &str) -> InferenceConfig {
        let dir = std::env::temp_dir().join(format!("mavtt-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let model = dir.join("grid_estimator.int8.onnx");
        fs::write(&model, b"onnx").unwrap();
        fs::write(dir.join("eval_metrics.json"), json).unwrap();
        let cfg = load_bundle_config(&model);
        let _ = fs::remove_dir_all(&dir);
        cfg
    }

    #[test]
    fn bundle_config_falls_back_on_malformed_json() {
        assert_eq!(
            load_config_from_json("malformed", r#"{"infer_size": 768,"#),
            InferenceConfig::default()
        );
        assert_eq!(
            load_config_from_json("not-object", r#"[768, 12, 384]"#),
            InferenceConfig::default()
        );
    }

    #[test]
    fn bundle_config_ignores_nested_keys_and_string_literals() {
        let cfg = load_config_from_json(
            "nested-and-strings",
            r#"{
  "notes": "\"infer_size\": 999, \"min_pitch\": 99",
  "nested": {
    "infer_size": 1024,
    "min_pitch": 20,
    "max_pitch": 400,
    "confidence_threshold": 0.9
  },
  "infer_size": 640
}"#,
        );
        assert_eq!(
            cfg,
            InferenceConfig {
                infer_size: 640,
                ..InferenceConfig::default()
            }
        );
    }

    #[test]
    fn bundle_config_rejects_invalid_and_out_of_bounds_fields_individually() {
        let cfg = load_config_from_json(
            "invalid-fields",
            r#"{
  "infer_size": 512.5,
  "min_pitch": 16,
  "max_pitch": 16,
  "confidence_threshold": 1.25
}"#,
        );
        assert_eq!(
            cfg,
            InferenceConfig {
                infer_size: DEFAULT_INFER_SIZE,
                min_pitch: 16,
                max_pitch: DEFAULT_MAX_PITCH,
                confidence_threshold: DEFAULT_CONFIDENCE_THRESHOLD,
            }
        );

        let above_upper = load_config_from_json(
            "above-upper",
            r#"{
  "infer_size": 4097,
  "min_pitch": "10",
  "max_pitch": 4097,
  "confidence_threshold": -0.01
}"#,
        );
        assert_eq!(above_upper, InferenceConfig::default());
    }

    #[test]
    fn bundle_config_accepts_valid_boundary_values() {
        let lower = load_config_from_json(
            "lower-bounds",
            r#"{
  "infer_size": 32,
  "min_pitch": 2,
  "max_pitch": 3,
  "confidence_threshold": 0.0
}"#,
        );
        assert_eq!(
            lower,
            InferenceConfig {
                infer_size: 32,
                min_pitch: 2,
                max_pitch: 3,
                confidence_threshold: 0.0,
            }
        );

        let upper = load_config_from_json(
            "upper-bounds",
            r#"{
  "infer_size": 4096,
  "min_pitch": 64,
  "max_pitch": 4096,
  "confidence_threshold": 1.0
}"#,
        );
        assert_eq!(
            upper,
            InferenceConfig {
                infer_size: MAX_INFER_SIZE,
                min_pitch: 64,
                max_pitch: MAX_PITCH_LIMIT,
                confidence_threshold: 1.0,
            }
        );
    }

    #[test]
    fn load_from_dir_handles_symbolic_value_info_dims() {
        use prost::Message as _;
        use tract_onnx::pb::{
            GraphProto, ModelProto, NodeProto, OperatorSetIdProto, TensorShapeProto, TypeProto,
            ValueInfoProto,
            tensor_proto::DataType,
            tensor_shape_proto::{Dimension, dimension::Value as DimValue},
            type_proto::{Tensor as TensorType, Value as TypeValue},
        };

        let tensor_type = |dims: &[DimValue]| TypeProto {
            denotation: String::new(),
            value: Some(TypeValue::TensorType(TensorType {
                elem_type: DataType::Float as i32,
                shape: Some(TensorShapeProto {
                    dim: dims
                        .iter()
                        .cloned()
                        .map(|v| Dimension {
                            denotation: String::new(),
                            value: Some(v),
                        })
                        .collect(),
                }),
            })),
        };
        let sym_shape = [
            DimValue::DimParam("batch".into()),
            DimValue::DimValue(3),
            DimValue::DimParam("height".into()),
            DimValue::DimParam("width".into()),
        ];

        let model = ModelProto {
            ir_version: 9,
            opset_import: vec![OperatorSetIdProto {
                domain: String::new(),
                version: 18,
            }],
            graph: Some(GraphProto {
                name: "test".into(),
                input: vec![ValueInfoProto {
                    name: "rgb".into(),
                    r#type: Some(tensor_type(&sym_shape)),
                    doc_string: String::new(),
                }],
                output: vec![ValueInfoProto {
                    name: "hvj".into(),
                    r#type: Some(tensor_type(&sym_shape)),
                    doc_string: String::new(),
                }],
                value_info: vec![ValueInfoProto {
                    name: "mid".into(),
                    r#type: Some(tensor_type(&sym_shape)),
                    doc_string: String::new(),
                }],
                node: vec![
                    NodeProto {
                        name: "relu".into(),
                        op_type: "Relu".into(),
                        input: vec!["rgb".into()],
                        output: vec!["mid".into()],
                        ..Default::default()
                    },
                    NodeProto {
                        name: "sig".into(),
                        op_type: "Sigmoid".into(),
                        input: vec!["mid".into()],
                        output: vec!["hvj".into()],
                        ..Default::default()
                    },
                ],
                ..Default::default()
            }),
            ..Default::default()
        };

        let dir = std::env::temp_dir().join(format!("mavtt-onnx-sym-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let bundle = dir.join("hvj/20261222");
        fs::create_dir_all(&bundle).unwrap();
        fs::write(
            bundle.join("grid_estimator.int8.onnx"),
            model.encode_to_vec(),
        )
        .unwrap();
        fs::write(bundle.join("eval_metrics.json"), r#"{"infer_size": 32}"#).unwrap();

        let estimator = GridEstimator::load_from_dir(&dir);
        assert!(estimator.is_some());

        let _ = fs::remove_dir_all(&dir);
    }
}
