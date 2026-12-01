# Copyright (c) 2024 Prince Canuma (MLX Audio, MIT License; see LICENSE-mlx-audio.txt).
# numpy port of stft() / istft() from sidecar/reuse_mlx/dsp.py (itself from mlx_audio/dsp.py, commit 93cfb9ff82c1).
"""STFT / inverse STFT on numpy arrays, equivalent to the MLX versions used by the RE-USE model (float32)."""

import numpy as np


def stft(x, n_fft, hop_length, window):
    """Reflect-padded (centre) STFT of a 1-D signal -> complex64 [frames, n_fft // 2 + 1]."""
    x = np.asarray(x, dtype=np.float32)
    w = np.asarray(window, dtype=np.float32)
    if w.shape[0] < n_fft:
        padding = n_fft - w.shape[0]
        w = np.pad(w, (padding // 2, padding - padding // 2))
    pad = n_fft // 2
    x = np.concatenate([x[1:pad + 1][::-1], x, x[-(pad + 1):-1][::-1]])
    num_frames = 1 + (x.shape[0] - n_fft) // hop_length
    if num_frames <= 0:
        raise ValueError("Input is too short for this n_fft / hop_length.")
    idx = np.arange(n_fft)[None, :] + hop_length * np.arange(num_frames)[:, None]
    frames = x[idx] * w
    return np.fft.rfft(frames, axis=-1).astype(np.complex64)


def istft(spec, hop_length, window, normalized=True):
    """Inverse of `stft` for spec [n_fft // 2 + 1, frames] (centre removed, divided by the summed squared window)."""
    spec = np.asarray(spec)
    n_fft = (spec.shape[0] - 1) * 2
    w = np.asarray(window, dtype=np.float32)
    if w.shape[0] < n_fft:
        padding = n_fft - w.shape[0]
        w = np.pad(w, (padding // 2, padding - padding // 2))
    num_frames = spec.shape[1]
    t = (num_frames - 1) * hop_length + n_fft
    frames = np.fft.irfft(spec, n=n_fft, axis=0).T.astype(np.float32) * w  # [frames, n_fft]
    out = np.zeros(t, dtype=np.float32)
    wsum = np.zeros(t, dtype=np.float32)
    norm = (w * w) if normalized else w
    for i in range(num_frames):
        a = i * hop_length
        out[a:a + n_fft] += frames[i]
        wsum[a:a + n_fft] += norm
    out = out / np.where(wsum > 1e-10, wsum, np.float32(1.0))
    start = n_fft // 2
    return out[start:t - start]
