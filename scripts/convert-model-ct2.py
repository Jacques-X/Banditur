#!/usr/bin/env python3
"""
Make the CTranslate2 copy of the Maltese Whisper model for the Windows engine (faster-whisper).

Run it by hand, once, on the Mac (or any machine with torch + transformers + ctranslate2 and internet), then publish
the folder with the models release (RELEASE.md -> Models) and put the printed lines into src-tauri/models.json.

  (a) PREFERRED - from the original Hugging Face checkpoint (full precision, nothing is lost):
        python3 scripts/convert-model-ct2.py --from-hf <checkpoint-dir> --out ct2-maltese-whisper

      <checkpoint-dir> is a downloaded `WhisperForConditionalGeneration` folder (config.json, model.safetensors or
      pytorch_model.bin, tokenizer/preprocessor files). Which checkpoint it is: scripts/verify-model-source.py.
      A ready CT2 candidate exists: carlosdanielhernandezmena/whisper-large-maltese-8k-steps-64h-ct2 (CC-BY-4.0). If the
      verify script says the local model IS carlosdanielhernandezmena/whisper-large-maltese-8k-steps-64h, that repository
      can be used as it is (download it, keep its licence note, no conversion needed).

  (b) FALLBACK - from the local MLX 4-bit weights (what the Mac app ships):
        python3 scripts/convert-model-ct2.py --from-mlx mlx-maltese-whisper-4bit --out ct2-maltese-whisper

      The 4-bit weights are de-quantised (MLX affine quantisation, see dequantise()) into an HF
      WhisperForConditionalGeneration (large-v2 shape) and converted. The result is the 4-bit model stored as float16:
      the Mac's own accuracy, no better. Tokenizer, preprocessor and generation config come from openai/whisper-large-v2
      (Hugging Face; or a local copy with --tokenizer-from <dir>).

Output folder (CTranslate2 layout, DECISIONS.md, 2026-12-01 Windows port): model.bin, config.json, tokenizer.json,
preprocessor_config.json, vocabulary.json. At the end it prints one models.json "files" entry per file
(name, asset, bytes, sha256).

Needs: numpy, safetensors (both modes); torch, transformers, ctranslate2 (the actual conversion). The de-quantiser
and the name mapping need only numpy and are unit-tested in sidecar/test_asr_backend.py.
"""

import argparse
import hashlib
import json
import os
import shutil
import sys
import tempfile

import numpy as np

REQUIRED_FILES = ["model.bin", "config.json", "tokenizer.json", "preprocessor_config.json", "vocabulary.json"]
ASSET_PREFIX = "maltese-whisper-ct2."
TOKENIZER_SOURCE = "openai/whisper-large-v2"


# ── MLX 4-bit affine quantisation ─────────────────────────────────────────────

def dequantise(packed, scales, biases, group_size=64, bits=4):
    """MLX `mx.quantize` (affine) back to floats, as float32.

    packed:  uint32 (rows, cols * bits / 32); each word holds 32/bits values, the FIRST value in the LOWEST bits
    scales:  (rows, cols / group_size); biases: same shape; one pair per `group_size` values along the last axis
    w = scale * q + bias        (verified against mlx/backend/cpu/quantized.cpp: `scale * (wi & mask) + bias`,
                                  `wi >>= bits` between values)
    """
    per_word = 32 // bits
    packed = np.ascontiguousarray(packed).astype(np.uint32, copy=False)
    shifts = (np.arange(per_word, dtype=np.uint32) * np.uint32(bits))
    q = (packed[..., None] >> shifts) & np.uint32((1 << bits) - 1)
    q = q.reshape(packed.shape[:-1] + (packed.shape[-1] * per_word,)).astype(np.float32)
    s = np.repeat(np.asarray(scales, dtype=np.float32), group_size, axis=-1)
    b = np.repeat(np.asarray(biases, dtype=np.float32), group_size, axis=-1)
    if s.shape != q.shape:
        raise ValueError(f"scales {np.shape(scales)} do not fit {q.shape} with group_size {group_size}")
    return q * s + b


def quantise(w, group_size=64, bits=4):
    """Plain min/max affine quantiser with MLX's layout. For tests and for reasoning about the error only: MLX's own
    `mx.quantize` additionally nudges scale/bias so the larger edge value is exact, so codes can differ by 1 in places."""
    w = np.asarray(w, dtype=np.float32)
    g = w.reshape(w.shape[:-1] + (w.shape[-1] // group_size, group_size))
    lo, hi = g.min(-1), g.max(-1)
    scales = np.maximum((hi - lo) / ((1 << bits) - 1), 1e-8).astype(np.float32)
    q = np.clip(np.rint((g - lo[..., None]) / scales[..., None]), 0, (1 << bits) - 1).astype(np.uint32)
    q = q.reshape(w.shape)
    per_word = 32 // bits
    words = q.reshape(w.shape[:-1] + (w.shape[-1] // per_word, per_word))
    packed = np.zeros(words.shape[:-1], dtype=np.uint32)
    for i in range(per_word):
        packed |= words[..., i] << np.uint32(i * bits)
    return packed, scales, lo.astype(np.float32)


# ── Names: MLX whisper -> Hugging Face WhisperForConditionalGeneration ────────

_BLOCK_PARTS = {
    "attn.query": "self_attn.q_proj", "attn.key": "self_attn.k_proj", "attn.value": "self_attn.v_proj",
    "attn.out": "self_attn.out_proj", "attn_ln": "self_attn_layer_norm",
    "cross_attn.query": "encoder_attn.q_proj", "cross_attn.key": "encoder_attn.k_proj",
    "cross_attn.value": "encoder_attn.v_proj", "cross_attn.out": "encoder_attn.out_proj",
    "cross_attn_ln": "encoder_attn_layer_norm",
    "mlp1": "fc1", "mlp2": "fc2", "mlp_ln": "final_layer_norm",
}
_FIXED = {
    "encoder.conv1": "model.encoder.conv1", "encoder.conv2": "model.encoder.conv2",
    "encoder.ln_post": "model.encoder.layer_norm",
    "decoder.token_embedding": "model.decoder.embed_tokens",
    "decoder.ln": "model.decoder.layer_norm",
}


def mlx_to_hf_name(name):
    """'encoder.blocks.3.attn.query.weight' -> 'model.encoder.layers.3.self_attn.q_proj.weight'.
    Returns None for tensors HF does not store (alignment_heads; the quantisation `scales` / `biases`)."""
    if name == "alignment_heads" or name.endswith(".scales") or name.endswith(".biases"):
        return None
    if name == "decoder.positional_embedding":
        return "model.decoder.embed_positions.weight"
    prefix, _, leaf = name.rpartition(".")  # leaf: weight | bias
    if prefix in _FIXED:
        return f"{_FIXED[prefix]}.{leaf}"
    parts = prefix.split(".")
    if len(parts) >= 4 and parts[0] in ("encoder", "decoder") and parts[1] == "blocks":
        part = ".".join(parts[3:])
        if part in _BLOCK_PARTS:
            return f"model.{parts[0]}.layers.{parts[2]}.{_BLOCK_PARTS[part]}.{leaf}"
    raise KeyError(f"no Hugging Face name for MLX tensor {name!r}")


def sinusoids(length, channels, max_timescale=10000):
    """Whisper's fixed encoder position table (MLX computes it, HF stores it as encoder.embed_positions.weight)."""
    log_inc = np.log(max_timescale) / (channels // 2 - 1)
    inv = np.exp(-log_inc * np.arange(channels // 2, dtype=np.float32))
    t = np.arange(length, dtype=np.float32)[:, None] * inv[None, :]
    return np.concatenate([np.sin(t), np.cos(t)], axis=1).astype(np.float32)


def mlx_tensors_to_hf(tensors, quantization=None):
    """Iterate (hf_name, float32 array) for a whole MLX checkpoint (dict name -> array). Lazy: one tensor at a time.
    quantization: {"group_size", "bits"} from the MLX config.json, or None for an unquantised checkpoint."""
    group_size = (quantization or {}).get("group_size", 64)
    bits = (quantization or {}).get("bits", 4)
    for name in sorted(tensors):
        hf = mlx_to_hf_name(name)
        if hf is None:
            continue
        w = tensors[name]
        stem = name[: -len(".weight")] if name.endswith(".weight") else None
        if stem is not None and quantization and stem + ".scales" in tensors:
            w = dequantise(w, tensors[stem + ".scales"], tensors[stem + ".biases"], group_size, bits)
        w = np.asarray(w, dtype=np.float32)
        if name.startswith("encoder.conv") and name.endswith(".weight"):
            w = np.ascontiguousarray(w.transpose(0, 2, 1))  # MLX (out, k, in) -> torch (out, in, k)
        yield hf, w
    # the output projection is tied to the token embedding
    yield "proj_out.weight", np.asarray(dequantise_or_plain(tensors, "decoder.token_embedding", group_size, bits, quantization), dtype=np.float32)


def dequantise_or_plain(tensors, stem, group_size, bits, quantization):
    if quantization and stem + ".scales" in tensors:
        return dequantise(tensors[stem + ".weight"], tensors[stem + ".scales"], tensors[stem + ".biases"], group_size, bits)
    return tensors[stem + ".weight"]


def hf_config_from_mlx(cfg):
    """transformers.WhisperConfig kwargs from MLX's config.json (large-v2 shape: 80 mels, 51865 tokens)."""
    return dict(
        vocab_size=cfg["n_vocab"], num_mel_bins=cfg["n_mels"], d_model=cfg["n_audio_state"],
        encoder_layers=cfg["n_audio_layer"], encoder_attention_heads=cfg["n_audio_head"],
        decoder_layers=cfg["n_text_layer"], decoder_attention_heads=cfg["n_text_head"],
        encoder_ffn_dim=cfg["n_audio_state"] * 4, decoder_ffn_dim=cfg["n_text_state"] * 4,
        max_source_positions=cfg["n_audio_ctx"], max_target_positions=cfg["n_text_ctx"],
    )


# ── Conversion ────────────────────────────────────────────────────────────────

def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def models_json_entries(folder):
    """The `files` entries for src-tauri/models.json (name, asset, bytes, sha256), in the required order."""
    out = []
    for name in REQUIRED_FILES:
        path = os.path.join(folder, name)
        if not os.path.isfile(path):
            raise SystemExit(f"missing in the output: {name}")
        out.append({"name": name, "asset": ASSET_PREFIX + name, "bytes": os.path.getsize(path), "sha256": _sha256(path)})
    return out


def run_converter(hf_dir, out_dir, quantization="float16"):
    import ctranslate2.converters as conv  # noqa: WPS433 (heavy, only when converting)
    conv.TransformersConverter(
        hf_dir, copy_files=["tokenizer.json", "preprocessor_config.json"], load_as_float16=True,
    ).convert(out_dir, quantization=quantization, force=True)


def ensure_tokenizer_files(hf_dir, tokenizer_from):
    """tokenizer.json + preprocessor_config.json (+ generation_config.json, which carries the alignment heads) must be
    next to the weights; fetch them from the large-v2 reference when the checkpoint dir lacks them."""
    need = ["tokenizer.json", "preprocessor_config.json", "generation_config.json"]
    missing = [n for n in need if not os.path.isfile(os.path.join(hf_dir, n))]
    if not missing:
        return
    if tokenizer_from and os.path.isdir(tokenizer_from):
        for n in missing:
            src = os.path.join(tokenizer_from, n)
            if os.path.isfile(src):
                shutil.copy(src, hf_dir)
        return
    from huggingface_hub import hf_hub_download
    for n in missing:
        shutil.copy(hf_hub_download(tokenizer_from or TOKENIZER_SOURCE, n), hf_dir)


def build_hf_from_mlx(mlx_dir, hf_dir, tokenizer_from):
    from safetensors.numpy import load_file
    import torch
    from transformers import WhisperConfig, WhisperForConditionalGeneration

    with open(os.path.join(mlx_dir, "config.json"), encoding="utf-8") as f:
        cfg = json.load(f)
    tensors = load_file(os.path.join(mlx_dir, "weights.safetensors"))
    config = WhisperConfig(**hf_config_from_mlx(cfg))
    model = WhisperForConditionalGeneration(config)
    state = {name: torch.from_numpy(w) for name, w in mlx_tensors_to_hf(tensors, cfg.get("quantization"))}
    state["model.encoder.embed_positions.weight"] = torch.from_numpy(sinusoids(config.max_source_positions, config.d_model))
    missing, unexpected = model.load_state_dict(state, strict=False)
    missing = [m for m in missing if m != "proj_out.weight"]  # tied to embed_tokens in HF
    if missing or unexpected:
        raise SystemExit(f"state dict mismatch: missing {missing[:5]} unexpected {unexpected[:5]}")
    model = model.half()
    model.save_pretrained(hf_dir)
    ensure_tokenizer_files(hf_dir, tokenizer_from)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument("--from-hf", metavar="DIR", help="original Hugging Face Whisper checkpoint folder (preferred)")
    src.add_argument("--from-mlx", metavar="DIR", help="MLX 4-bit folder (config.json + weights.safetensors)")
    ap.add_argument("--out", required=True, help="output folder (CTranslate2 layout); must not exist yet")
    ap.add_argument("--tokenizer-from", help=f"folder or HF repo with tokenizer.json etc. (default {TOKENIZER_SOURCE})")
    ap.add_argument("--quantization", default="float16", help="CTranslate2 weight type (default float16)")
    args = ap.parse_args(argv)
    if os.path.exists(args.out):
        raise SystemExit(f"{args.out} exists already; pick a new folder")

    if args.from_hf:
        hf_dir = args.from_hf
        ensure_tokenizer_files(hf_dir, args.tokenizer_from)  # only adds tokenizer.json etc. when the checkpoint lacks them
        run_converter(hf_dir, args.out, args.quantization)
    else:
        with tempfile.TemporaryDirectory(prefix="banditur-hf-") as tmp:
            build_hf_from_mlx(args.from_mlx, tmp, args.tokenizer_from)
            run_converter(tmp, args.out, args.quantization)

    entries = models_json_entries(args.out)
    print(json.dumps(entries, indent=2))
    print(f"\n{len(entries)} files in {args.out}; add them to the 'maltese-whisper-ct2' model in src-tauri/models.json "
          "and publish the folder's files as release assets (RELEASE.md -> Models).", file=sys.stderr)


if __name__ == "__main__":
    main()
