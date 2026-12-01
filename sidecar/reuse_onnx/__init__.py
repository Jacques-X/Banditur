# SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES.
# SPDX-License-Identifier: OpenMDW-1.1
"""NVIDIA NemotronLabs RE-USE speech enhancement through ONNX Runtime (Windows; EXPERIMENTAL spike).

Runtime = numpy + onnxruntime. `model.onnx` is exported from NVIDIA's weights (OpenMDW-1.1) by
scripts/export-reuse-onnx.py; NVIDIA's LICENSE must stay next to it. Pre/post-processing and config are
ports of sidecar/reuse_mlx (mlx-audio, MIT; see ../reuse_mlx/LICENSE-mlx-audio.txt).
"""

from .model import Model, load_model

__all__ = ["Model", "load_model"]
