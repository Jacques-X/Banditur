# SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES.
# SPDX-License-Identifier: OpenMDW-1.1
# Pre/post-processing is a numpy port of Model.enhance_chunk in sidecar/reuse_mlx/model.py (mlx-audio, MIT).
"""RE-USE speech enhancement through ONNX Runtime (numpy + onnxruntime only; no torch, no MLX).

`model.onnx` holds the network (scripts/export-reuse-onnx.py); the STFT, the compression and the iSTFT are here.
Same method as the MLX model: `enhance_chunk(audio, sample_rate)` -> same-length float32 array.
"""

import json
from pathlib import Path

import numpy as np

from .config import ModelConfig
from .dsp import istft, stft

PROVIDERS = ("CUDAExecutionProvider", "CPUExecutionProvider")


def hann(win):
    return (0.5 - 0.5 * np.cos(2 * np.pi * np.arange(win) / win)).astype(np.float32)


def compress(magnitude, compression):
    if compression in ("log1p", "relu_log1p", "signed_log1p"):
        return np.log1p(magnitude)
    return magnitude ** compression


def decompress(magnitude, compression):
    if compression == "relu_log1p":
        return np.expm1(np.maximum(magnitude, 0))
    if compression == "log1p":
        return np.expm1(magnitude)
    if compression == "signed_log1p":
        return np.sign(magnitude) * np.expm1(np.abs(magnitude))
    return np.maximum(magnitude, 0) ** (1 / compression)


def prepare(audio, n_fft, hop, win):
    """audio -> (compressed-magnitude-input [F, T], phase [F, T]) before the network; also returns the length."""
    audio = np.asarray(audio, dtype=np.float32)
    window = hann(win)
    spectrum = stft(audio, n_fft, hop, window).T  # [F, T]
    return spectrum, window


def finish(spectrum_mag, phase_r, phase_i, length, compression, hop, window):
    """Network outputs [F, T] -> enhanced audio of exactly `length` samples."""
    magnitude = spectrum_mag
    # Match the released inference script's sweep-artifact suppression.
    silent = np.mean((magnitude <= 0).astype(np.float32), axis=0) > 0.5
    magnitude = np.where(silent[None], np.float32(0), magnitude)
    magnitude = decompress(magnitude, compression)
    phase = np.arctan2(phase_i, phase_r)
    spectrum = (magnitude * (np.cos(phase) + 1j * np.sin(phase))).astype(np.complex64)
    enhanced = istft(spectrum, hop, window, normalized=True)
    if enhanced.shape[0] < length:
        enhanced = np.pad(enhanced, (0, length - enhanced.shape[0]), constant_values=1e-8)
    return enhanced[:length].astype(np.float32)


class Model:
    """`runner(magnitude [1,F,T], phase [1,F,T]) -> (mask, phase_r, phase_i)` is the network (an ONNX session by default)."""

    def __init__(self, config, runner):
        self.config = config
        self.runner = runner

    def enhance_chunk(self, audio, sample_rate):
        audio = np.asarray(audio, dtype=np.float32)
        length = audio.shape[0]
        n_fft, hop, win = self.config.stft_sizes(sample_rate)
        # Reflection padding needs more than half an FFT of input.
        if length <= n_fft // 2:
            audio = np.pad(audio, (0, n_fft // 2 + 1 - length))
        spectrum, window = prepare(audio, n_fft, hop, win)
        compression = self.config.compress_factor
        magnitude = compress(np.abs(spectrum), compression).astype(np.float32)
        # -0.0 imaginary parts must be +0.0 (PyTorch's rfft returns +0j; -pi vs +pi changes the prediction).
        imaginary = spectrum.imag + np.float32(0.0)
        phase = np.arctan2(imaginary, spectrum.real).astype(np.float32)
        mask, pr, pi = self.runner(magnitude[None], phase[None])
        return finish(mask[0], pr[0], pi[0], length, compression, hop, window)


def session_runner(model_path, providers=None):
    import onnxruntime as ort

    available = ort.get_available_providers()
    wanted = [p for p in (providers or PROVIDERS) if p in available] or ["CPUExecutionProvider"]
    options = ort.SessionOptions()
    options.log_severity_level = 3
    session = ort.InferenceSession(str(model_path), sess_options=options, providers=wanted)

    def run(magnitude, phase):
        out = session.run(None, {"magnitude": magnitude, "phase": phase})
        return out[0], out[1], out[2]

    run.providers = session.get_providers()
    return run


def load_model(model_dir, providers=None):
    """Build the model from `<dir>/config.json` + `<dir>/model.onnx`."""
    folder = Path(model_dir)
    raw = json.loads((folder / "config.json").read_text(encoding="utf-8"))
    return Model(ModelConfig.from_dict(raw), session_runner(folder / "model.onnx", providers))
