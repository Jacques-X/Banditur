#!/usr/bin/env python3
"""
Is a Hugging Face Whisper checkpoint the model the Mac app ships (the MLX 4-bit weights)?

  python3 scripts/verify-model-source.py --mlx mlx-maltese-whisper-4bit --hf <checkpoint-dir>

Candidates: carlosdanielhernandezmena/whisper-large-maltese-8k-steps-64h, anuragshas/whisper-large-v2-mt.
Download one (model.safetensors or pytorch_model.bin + config.json) and point --hf at it; run again for the other.

How it works (numpy + safetensors only; torch is used only to read a pickled pytorch_model.bin, and only if present):
the MLX weights are 4-bit, so each group of 64 values w was stored as round((w - bias) / scale) with one fp16 scale and bias
per group. Whatever the original was, de-quantising MLX gives a value within HALF a quantisation step (scale / 2) of
the original (plus a hair of fp16 rounding). So for the SAME model every element of the HF tensor lies within
scale / 2 of the de-quantised MLX tensor; for a different model (even another fine-tune of the same base) a few percent
of elements fall outside, and the mean error is clearly larger than the uniform-rounding value 0.25 steps.
The verdict is "same model" only when (almost) no element is outside the half step.

Exit code 0 = same model, 1 = different model, 2 = could not compare.
"""

import argparse
import importlib.util
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLE = [  # a spread over encoder/decoder, attention/MLP, first/middle/last layer, plus the embedding
    "encoder.blocks.0.attn.query", "encoder.blocks.0.mlp1", "encoder.blocks.15.attn.value", "encoder.blocks.31.mlp2",
    "decoder.blocks.0.attn.key", "decoder.blocks.0.cross_attn.out", "decoder.blocks.15.mlp1", "decoder.blocks.31.mlp2",
    "decoder.token_embedding",
]
MAX_OUTSIDE_FRACTION = 1e-4   # same model: at most this share of elements beyond half a step (fp16 rounding slop only)
MAX_MEAN_STEPS = 0.30         # same model: mean |diff| is about 0.25 step (uniform rounding error)


def _load_converter():
    spec = importlib.util.spec_from_file_location("convert_model_ct2", os.path.join(HERE, "convert-model-ct2.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def compare_tensor(dequantised, reference, scales, group_size=64):
    """Error of `reference` (HF, full precision) against the de-quantised MLX tensor, measured in quantisation steps.
    Returns dict(max_steps, mean_steps, outside) where outside = share of elements beyond half a step + fp16 slop."""
    ref = np.asarray(reference, dtype=np.float32)
    deq = np.asarray(dequantised, dtype=np.float32)
    if ref.shape != deq.shape:
        raise ValueError(f"shape {ref.shape} != {deq.shape}")
    step = np.repeat(np.abs(np.asarray(scales, dtype=np.float32)), group_size, axis=-1)
    step = np.maximum(step, 1e-12)
    diff = np.abs(ref - deq)
    ratio = diff / step
    # fp16 scale + bias carry ~2^-10 relative error each: allow a few ulps of the magnitude involved
    slop = (np.abs(deq) + step) * 2.0 ** -9
    outside = float(np.mean(diff > 0.5 * step + slop))
    return {"max_steps": float(ratio.max()), "mean_steps": float(ratio.mean()), "outside": outside}


def verdict(results):
    """results: list of compare_tensor dicts -> (is_same, text)."""
    worst_outside = max(r["outside"] for r in results)
    mean_steps = float(np.mean([r["mean_steps"] for r in results]))
    same = worst_outside <= MAX_OUTSIDE_FRACTION and mean_steps <= MAX_MEAN_STEPS
    return same, worst_outside, mean_steps


# ── Reading checkpoints ───────────────────────────────────────────────────────

def mlx_reader(folder):
    from safetensors import safe_open
    with open(os.path.join(folder, "config.json"), encoding="utf-8") as f:
        cfg = json.load(f)
    q = cfg.get("quantization") or {}
    handle = safe_open(os.path.join(folder, "weights.safetensors"), "np")
    return handle, int(q.get("group_size", 64)), int(q.get("bits", 4))


def hf_reader(folder):
    """name -> numpy float32 getter for a HF checkpoint folder (safetensors, sharded or not, or pytorch_model.bin)."""
    index = os.path.join(folder, "model.safetensors.index.json")
    single = os.path.join(folder, "model.safetensors")
    if os.path.isfile(index) or os.path.isfile(single):
        from safetensors import safe_open
        if os.path.isfile(index):
            with open(index, encoding="utf-8") as f:
                weight_map = json.load(f)["weight_map"]
            files = {}
            def get(name):
                shard = weight_map[name]
                if shard not in files:
                    files[shard] = safe_open(os.path.join(folder, shard), "np")
                return files[shard].get_tensor(name)
            return get, set(weight_map)
        h = safe_open(single, "np")
        return h.get_tensor, set(h.keys())
    binf = os.path.join(folder, "pytorch_model.bin")
    if os.path.isfile(binf):
        try:
            import torch
        except ImportError:
            raise SystemExit("pytorch_model.bin is a pickle: install torch, or download the model.safetensors version")
        state = torch.load(binf, map_location="cpu", weights_only=True)
        return (lambda n: state[n].float().numpy()), set(state)
    raise SystemExit(f"no model.safetensors / pytorch_model.bin in {folder}")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--mlx", required=True, help="folder with config.json + weights.safetensors (MLX 4-bit)")
    ap.add_argument("--hf", required=True, help="Hugging Face checkpoint folder to test")
    ap.add_argument("--tensors", type=int, default=len(SAMPLE), help="how many of the sample tensors to check")
    args = ap.parse_args(argv)

    conv = _load_converter()
    mlx, group_size, bits = mlx_reader(args.mlx)
    get_hf, hf_names = hf_reader(args.hf)
    prefix = "" if any(n.startswith("model.") for n in hf_names) else None
    if prefix is None:
        print("note: the checkpoint has no 'model.' prefix; trying names without it", file=sys.stderr)

    results = []
    print(f"{'tensor':44} {'max (steps)':>12} {'mean (steps)':>13} {'outside half step':>18}")
    for stem in SAMPLE[: args.tensors]:
        hf_name = conv.mlx_to_hf_name(stem + ".weight")
        if prefix is None:
            hf_name = hf_name[len("model."):]
        if hf_name not in hf_names:
            print(f"{stem:44} not in the checkpoint ({hf_name})")
            continue
        deq = conv.dequantise(mlx.get_tensor(stem + ".weight"), mlx.get_tensor(stem + ".scales"),
                              mlx.get_tensor(stem + ".biases"), group_size, bits)
        ref = get_hf(hf_name)
        if ref.shape != deq.shape:
            print(f"{stem:44} shape {ref.shape} vs {deq.shape}: different architecture")
            print("\nVERDICT: different model")
            return 1
        r = compare_tensor(deq, ref, mlx.get_tensor(stem + ".scales"), group_size)
        results.append(r)
        print(f"{stem:44} {r['max_steps']:12.3f} {r['mean_steps']:13.3f} {r['outside'] * 100:17.3f}%")

    if not results:
        print("\nVERDICT: could not compare (no tensor matched)")
        return 2
    same, worst, mean = verdict(results)
    print(f"\nworst share outside half a step: {worst * 100:.4f}%   mean error: {mean:.3f} steps (same model: ~0.25, 0 outside)")
    print("VERDICT: same model" if same else "VERDICT: different model")
    return 0 if same else 1


if __name__ == "__main__":
    sys.exit(main())
