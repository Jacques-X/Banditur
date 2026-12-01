#!/usr/bin/env python3
# SPDX-FileCopyrightText: Copyright (c) 2026 NVIDIA CORPORATION & AFFILIATES.
# SPDX-License-Identifier: OpenMDW-1.1
# ONNX graph written layer by layer after sidecar/reuse_mlx (MLX port of NVIDIA-NemotronLabs-RE-USE from mlx-audio,
# MIT; see sidecar/reuse_mlx/LICENSE-mlx-audio.txt). EXPERIMENTAL (Windows spike).
"""Build-time tool: export NVIDIA NemotronLabs RE-USE to ONNX for the Windows engine (onnxruntime, no torch).

    python scripts/export-reuse-onnx.py --model-dir <folder with config.json + model.safetensors> --out model.onnx

Needs numpy, onnx and safetensors on the build machine (NOT torch, NOT in the engine bundle).

The graph is written directly with onnx.helper from NVIDIA's checkpoint (PyTorch layout, so no weight
conversion). It contains the network only: compressed magnitude + phase [1, F, T] in; compressed magnitude
and the two phase conv outputs [1, F, T] out (atan2 is done by the runtime), F and T dynamic. STFT / iSTFT and
the post-processing are numpy code in sidecar/reuse_onnx.

The Mamba selective scan is the ONNX `Scan` operator (one step = a few elementwise ops + a batched MatMul; the
forward and backward direction of a bidirectional block run as one scan). Standard ops only, opset 17.

model.onnx is a derived artefact of NVIDIA's weights (OpenMDW-1.1): the weights' LICENSE must ship next to it
(this script copies LICENSE and config.json into the output folder).
"""

import argparse
import hashlib
import json
import math
import os
import shutil

import numpy as np
from onnx import TensorProto as TP, helper as h, numpy_helper

OPSET = 17
INT64_MIN = -(2 ** 63)

CONFIG_DEFAULTS = dict(
    hid_feature=64, num_tfmamba=30, d_state=16, d_conv=4, expand=4, input_channel=2, output_channel=1,
)


def load_config(raw):
    """Same merge rules as sidecar/reuse_mlx/config.py (only the fields the network needs)."""
    values = {**raw, **raw.get("model_cfg", {}), **raw.get("stft_cfg", {})}
    cfg = dict(CONFIG_DEFAULTS)
    cfg.update({k: v for k, v in values.items() if k in CONFIG_DEFAULTS})
    return argparse.Namespace(**cfg)


class Graph:
    """Tiny helper around onnx.helper: unique names, initializers, one `op()` call per node."""

    def __init__(self):
        self.nodes, self.inits, self._n = [], [], 0

    def name(self, hint="t"):
        self._n += 1
        return f"{hint}_{self._n}"

    def const(self, value, hint="c", dtype=None):
        arr = np.asarray(value, dtype=dtype)
        if arr.dtype == np.float64:
            arr = arr.astype(np.float32)
        name = self.name(hint)
        self.inits.append(numpy_helper.from_array(arr.copy(order="C"), name))
        return name

    def op(self, op_type, inputs, outputs=1, **attrs):
        outs = [self.name(op_type.lower()) for _ in range(outputs)]
        self.nodes.append(h.make_node(op_type, list(inputs), outs, name=outs[0], **attrs))
        return outs[0] if outputs == 1 else outs

    def ints(self, values):
        return self.const(np.asarray(values, dtype=np.int64), "i")

    def dims(self, x, idx):
        """Selected dimensions of x as a 1-D int64 tensor."""
        return self.op("Gather", [self.op("Shape", [x]), self.ints(idx)], axis=0)

    def reshape(self, x, shape):
        return self.op("Reshape", [x, shape])

    def transpose(self, x, perm):
        return self.op("Transpose", [x], perm=list(perm))

    def concat(self, xs, axis):
        return self.op("Concat", xs, axis=axis)

    def silu(self, x):
        return self.op("Mul", [x, self.op("Sigmoid", [x])])

    def linear(self, x, w, b=None):
        """x [..., in] @ w.T (+ b), w in PyTorch layout [out, in]."""
        y = self.op("MatMul", [x, self.const(np.ascontiguousarray(w.T), "w")])
        return y if b is None else self.op("Add", [y, self.const(b, "b")])

    def flip(self, x, axis):
        return self.op("Slice", [x, self.ints([-1]), self.ints([INT64_MIN]), self.ints([axis]), self.ints([-1])])


def scan_body(a_name):
    """One recurrence step. Inputs: h [B,2,I,N]; dtx, dt [B,2,I]; b, c [B,2,N]. Outputs: h', y [B,2,I]."""
    vi = lambda name, shape: h.make_tensor_value_info(name, TP.FLOAT, shape)  # ranks must be known to ORT's Scan
    last = h.make_tensor("ax_last", TP.INT64, [1], [-1])
    two = h.make_tensor("ax_2", TP.INT64, [1], [2])
    nodes = [
        h.make_node("Unsqueeze", ["dt", "ax_last"], ["dt_u"]),
        h.make_node("Mul", ["dt_u", a_name], ["dta"]),
        h.make_node("Exp", ["dta"], ["da"]),
        h.make_node("Unsqueeze", ["dtx", "ax_last"], ["dtx_u"]),
        h.make_node("Unsqueeze", ["b", "ax_2"], ["b_u"]),
        h.make_node("Mul", ["dtx_u", "b_u"], ["dbx"]),
        h.make_node("Mul", ["da", "h"], ["hd"]),
        h.make_node("Add", ["hd", "dbx"], ["h_new"]),
        h.make_node("Unsqueeze", ["c", "ax_last"], ["c_u"]),
        h.make_node("MatMul", ["h_new", "c_u"], ["y_u"]),
        h.make_node("Squeeze", ["y_u", "ax_last"], ["y"]),
    ]
    return h.make_graph(
        nodes, "scan_body",
        [vi("h", ["b", 2, "i", "n"]), vi("dtx", ["b", 2, "i"]), vi("dt", ["b", 2, "i"]), vi("b", ["b", 2, "n"]), vi("c", ["b", 2, "n"])],
        [vi("h_new", ["b", 2, "i", "n"]), vi("y", ["b", 2, "i"])], initializer=[last, two],
    )


class Builder:
    def __init__(self, weights, cfg):
        self.w, self.cfg, self.g = weights, cfg, Graph()
        self._scans = 0

    # -- small layers ---------------------------------------------------------------------------------------
    def conv(self, x, key, stride=(1, 1), pad=(0, 0), dilation=(1, 1)):
        w = self.w[key + ".weight"]
        ins = [x, self.g.const(w, "cw"), self.g.const(self.w[key + ".bias"], "cb")]
        return self.g.op("Conv", ins, kernel_shape=list(w.shape[2:]), strides=list(stride),
                         pads=[pad[0], pad[1], pad[0], pad[1]], dilations=list(dilation))

    def norm_act(self, x, key):
        """InstanceNorm (affine) + PReLU, keys `<key>.1.*` and `<key>.2.weight`."""
        g = self.g
        x = g.op("InstanceNormalization", [x, g.const(self.w[key + ".1.weight"]), g.const(self.w[key + ".1.bias"])],
                 epsilon=1e-5)
        slope = self.w[key + ".2.weight"].reshape(-1, 1, 1)
        return g.op("PRelu", [x, g.const(slope, "slope")])

    def dense_block(self, x, key):
        g = self.g
        skip = x
        for i in range(4):
            k = f"{key}.dense_block.{i}"
            x = self.norm_act(self.conv(skip, k + ".0", pad=(2 ** i, 1), dilation=(2 ** i, 1)), k)
            skip = g.concat([x, skip], 1)
        return x

    def subpixel(self, x, key, factor):
        """Conv (1,3) then channels [factor, C] -> frequency axis x factor (NCHW, W = frequency here)."""
        g = self.g
        x = self.conv(x, key + ".conv", pad=(0, 1))
        c = self.w[key + ".conv.weight"].shape[0] // factor
        sh = g.concat([g.dims(x, [0]), g.ints([factor, c]), g.dims(x, [2, 3])], 0)
        x = g.transpose(g.reshape(x, sh), (0, 2, 3, 4, 1))  # [B, c, H, W, factor]
        return g.reshape(x, g.concat([g.dims(x, [0, 1, 2]), g.ints([-1])], 0))

    # -- Mamba ----------------------------------------------------------------------------------------------
    def mamba_pre(self, x, key):
        g, w, cfg = self.g, self.w, self.cfg
        inner = w[key + ".conv1d.bias"].shape[0]
        xz = g.linear(x, w[key + ".in_proj.weight"])
        xs, z = g.op("Split", [xz, g.ints([inner, inner])], outputs=2, axis=-1)
        xt = g.op("Pad", [g.transpose(xs, (0, 2, 1)), g.ints([0, 0, cfg.d_conv - 1, 0, 0, 0])])
        xt = g.op("Conv", [xt, g.const(w[key + ".conv1d.weight"]), g.const(w[key + ".conv1d.bias"])],
                  kernel_shape=[cfg.d_conv], group=inner)
        xc = g.silu(g.transpose(xt, (0, 2, 1)))
        dt_rank = w[key + ".dt_proj.weight"].shape[1]
        dt, b, c = g.op("Split", [g.linear(xc, w[key + ".x_proj.weight"]), g.ints([dt_rank, cfg.d_state, cfg.d_state])],
                        outputs=3, axis=-1)
        dt = g.op("Softplus", [g.linear(dt, w[key + ".dt_proj.weight"], w[key + ".dt_proj.bias"])])
        return xc, dt, b, c, z

    def mamba_post(self, scan_y, xc, z, key):
        g, w = self.g, self.w
        y = g.op("Add", [scan_y, g.op("Mul", [xc, g.const(w[key + ".D"], "D")])])
        return g.linear(g.op("Mul", [y, g.silu(z)]), w[key + ".out_proj.weight"])

    def bidirectional(self, x, key):
        g, w = self.g, self.w
        fk, bk = key + ".forward_blocks", key + ".backward_blocks"
        xr = g.flip(x, 1)
        xf, dtf, bf, cf, zf = self.mamba_pre(x, fk)
        xb, dtb, bb, cb, zb = self.mamba_pre(xr, bk)
        stack = lambda p, q: g.concat([g.op("Unsqueeze", [p, g.ints([2])]), g.op("Unsqueeze", [q, g.ints([2])])], 2)
        sx, sdt = stack(xf, xb), stack(dtf, dtb)  # [B, L, 2, *]
        a = np.stack([-np.exp(w[fk + ".A_log"].astype(np.float32)), -np.exp(w[bk + ".A_log"].astype(np.float32))])
        a_name = g.const(a, "A")  # [2, I, N]
        t = lambda v: g.transpose(v, (1, 0, 2, 3))  # [L, B, 2, *]
        h0 = g.op("ConstantOfShape", [g.concat([g.dims(sx, [0]), g.ints(list(a.shape))], 0)],
                  value=h.make_tensor("zero", TP.FLOAT, [1], [0.0]))
        _, y = g.op("Scan", [h0, t(g.op("Mul", [sdt, sx])), t(sdt), t(stack(bf, bb)), t(stack(cf, cb))], outputs=2,
                    body=scan_body(a_name), num_scan_inputs=4)
        y = g.transpose(y, (1, 0, 2, 3))  # [B, L, 2, I]
        self._scans += 1
        pick = lambda d: g.op("Gather", [y, g.const(np.asarray(d, dtype=np.int64))], axis=2)
        forward = g.op("Add", [self.mamba_post(pick(0), xf, zf, fk), x])
        backward = g.op("Add", [g.flip(self.mamba_post(pick(1), xb, zb, bk), 1), x])
        # (backward block + flipped input) flipped back == flip(block output) + input
        out = g.linear(g.concat([forward, backward], -1), w[key + ".output_proj.weight"], w[key + ".output_proj.bias"])
        return g.op("LayerNormalization", [out, g.const(w[key + ".norm.weight"]), g.const(w[key + ".norm.bias"])],
                    axis=-1, epsilon=1e-5)

    def tf_block(self, x, i, shapes):
        g = self.g
        s_tf_tail, s_tf, s_tail, s = shapes
        key = f"TSMamba.{i}"
        xt = g.reshape(g.transpose(x, (0, 2, 1, 3)), s_tf_tail)  # [B*F, T, C]
        xt = g.op("Add", [self.bidirectional(xt, key + ".time_mamba"), xt])
        x = g.transpose(g.reshape(xt, s_tf), (0, 2, 1, 3))
        xf = g.reshape(x, s_tail)  # [B*T, F, C]
        xf = g.op("Add", [self.bidirectional(xf, key + ".freq_mamba"), xf])
        return g.reshape(xf, s)

    # -- decoders -------------------------------------------------------------------------------------------
    def decoder(self, x, key, phase, crop):
        g = self.g
        x = self.dense_block(x, key + ".dense_block")
        x = self.norm_act(self.subpixel(x, key + ".up_conv1.0", 2), key + ".up_conv1")
        x = g.transpose(x, (0, 1, 3, 2))
        x = self.norm_act(self.subpixel(x, key + ".up_conv2.0", 4), key + ".up_conv2")
        x = g.transpose(x, (0, 1, 3, 2))
        convs = ["phase_conv_r", "phase_conv_i"] if phase else ["final_conv"]
        outs = []
        for name in convs:
            y = self.conv(x, f"{key}.{name}")
            y = g.op("Slice", [y, g.ints([0, 0]), crop, g.ints([2, 3])])  # [:, :, :T, :F]
            y = g.op("Squeeze", [y, g.ints([1])])  # output_channel == 1
            outs.append(g.transpose(y, (0, 2, 1)))  # [B, F, T]
        return outs

    # -- whole network --------------------------------------------------------------------------------------
    def build(self):
        g, cfg = self.g, self.cfg
        mag = h.make_tensor_value_info("magnitude", TP.FLOAT, [1, "freq", "time"])
        phase = h.make_tensor_value_info("phase", TP.FLOAT, [1, "freq", "time"])
        crop = g.concat([g.dims("magnitude", [2]), g.dims("magnitude", [1])], 0)  # ends for H = T, W = F
        x = g.concat([g.op("Unsqueeze", ["magnitude", g.ints([1])]), g.op("Unsqueeze", ["phase", g.ints([1])])], 1)
        x = g.transpose(x, (0, 1, 3, 2))  # [B, 2, T, F]
        x = g.op("Pad", [x, g.ints([0, 0, 0, 0, 0, 0, 2, 2])])
        enc = "dense_encoder"
        x = self.norm_act(self.conv(x, enc + ".dense_conv_1.0"), enc + ".dense_conv_1")
        x = self.dense_block(x, enc + ".dense_block")
        x = self.norm_act(self.conv(x, enc + ".dense_conv_2.0", stride=(4, 2)), enc + ".dense_conv_2")
        x = g.transpose(x, (0, 2, 3, 1))  # [B, T', F', C]
        s = g.op("Shape", [x])
        s_tf = g.op("Gather", [s, g.ints([0, 2, 1, 3])], axis=0)
        shapes = (
            g.concat([g.ints([-1]), g.op("Gather", [s_tf, g.ints([2, 3])], axis=0)], 0), s_tf,
            g.concat([g.ints([-1]), g.op("Gather", [s, g.ints([2, 3])], axis=0)], 0), s,
        )
        for i in range(cfg.num_tfmamba):
            x = self.tf_block(x, i, shapes)
        x = g.transpose(x, (0, 3, 1, 2))
        (mask,) = self.decoder(x, "mask_decoder", False, crop)
        pr, pi = self.decoder(x, "phase_decoder", True, crop)
        outs = []
        for name, src in (("mask", mask), ("phase_r", pr), ("phase_i", pi)):
            outs.append(g.op("Identity", [src]))
            g.nodes[-1].output[0] = name
        graph = h.make_graph(
            g.nodes, "reuse", [mag, phase],
            [h.make_tensor_value_info(n, TP.FLOAT, [1, "freq", "time"]) for n in ("mask", "phase_r", "phase_i")],
            initializer=g.inits,
        )
        model = h.make_model(graph, opset_imports=[h.make_opsetid("", OPSET)], producer_name="banditur-export-reuse")
        model.ir_version = 8
        return model


def build_model(weights, cfg):
    return Builder({k: np.asarray(v, dtype=np.float32) for k, v in weights.items()}, cfg).build()


def random_weights(cfg, seed=0):
    """A random checkpoint with NVIDIA's key names and PyTorch layout (for tests), any config."""
    rng = np.random.default_rng(seed)
    dim, inner = cfg.hid_feature, cfg.hid_feature * cfg.expand
    dt_rank = math.ceil(dim / 16)
    w = {}

    def rnd(*shape, scale=0.2):
        return (rng.standard_normal(shape) * scale).astype(np.float32)

    def norm_act(key):
        w[key + ".1.weight"] = (1 + rnd(dim, scale=0.1))
        w[key + ".1.bias"] = rnd(dim, scale=0.1)
        w[key + ".2.weight"] = np.abs(rnd(dim, scale=0.3)) + 0.05

    def conv(key, cin, cout, k):
        w[key + ".weight"], w[key + ".bias"] = rnd(cout, cin, *k, scale=0.15), rnd(cout, scale=0.1)

    def dense_block(key):
        for i in range(4):
            conv(f"{key}.dense_block.{i}.0", dim * (i + 1), dim, (3, 3))
            norm_act(f"{key}.dense_block.{i}")

    conv("dense_encoder.dense_conv_1.0", cfg.input_channel, dim, (1, 1)); norm_act("dense_encoder.dense_conv_1")
    dense_block("dense_encoder.dense_block")
    conv("dense_encoder.dense_conv_2.0", dim, dim, (1, 3)); norm_act("dense_encoder.dense_conv_2")
    for i in range(cfg.num_tfmamba):
        for part in ("time_mamba", "freq_mamba"):
            k = f"TSMamba.{i}.{part}"
            for d in ("forward_blocks", "backward_blocks"):
                m = f"{k}.{d}"
                w[m + ".in_proj.weight"] = rnd(2 * inner, dim)
                w[m + ".conv1d.weight"], w[m + ".conv1d.bias"] = rnd(inner, 1, cfg.d_conv), rnd(inner, scale=0.1)
                w[m + ".x_proj.weight"] = rnd(dt_rank + 2 * cfg.d_state, inner)
                w[m + ".dt_proj.weight"], w[m + ".dt_proj.bias"] = rnd(inner, dt_rank, scale=0.5), rnd(inner, scale=0.5)
                w[m + ".A_log"] = np.log(np.tile(np.arange(1, cfg.d_state + 1, dtype=np.float32), (inner, 1))) + rnd(inner, cfg.d_state, scale=0.1)
                w[m + ".D"] = 1 + rnd(inner, scale=0.1)
                w[m + ".out_proj.weight"] = rnd(dim, inner)
            w[k + ".output_proj.weight"], w[k + ".output_proj.bias"] = rnd(dim, 2 * dim), rnd(dim, scale=0.1)
            w[k + ".norm.weight"], w[k + ".norm.bias"] = 1 + rnd(dim, scale=0.1), rnd(dim, scale=0.1)
    for dec, phase in (("mask_decoder", False), ("phase_decoder", True)):
        dense_block(dec + ".dense_block")
        conv(dec + ".up_conv1.0.conv", dim, dim * 2, (1, 3)); norm_act(dec + ".up_conv1")
        conv(dec + ".up_conv2.0.conv", dim, dim * 4, (1, 3)); norm_act(dec + ".up_conv2")
        for name in (["phase_conv_r", "phase_conv_i"] if phase else ["final_conv"]):
            conv(f"{dec}.{name}", dim, cfg.output_channel, (1, 1))
    return w


def sha256(path):
    d = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            d.update(block)
    return d.hexdigest()


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model-dir", required=True, help="folder with config.json + model.safetensors (NVIDIA's files)")
    ap.add_argument("--out", required=True, help="model.onnx to write; config.json and LICENSE are copied next to it")
    args = ap.parse_args(argv)
    import onnx
    from safetensors.numpy import load_file

    with open(os.path.join(args.model_dir, "config.json"), encoding="utf-8") as f:
        raw = json.load(f)
    model = build_model(load_file(os.path.join(args.model_dir, "model.safetensors")), load_config(raw))
    onnx.checker.check_model(model)
    onnx.save(model, args.out)
    out_dir = os.path.dirname(os.path.abspath(args.out))
    for name in ("config.json", "LICENSE"):
        src = os.path.join(args.model_dir, name)
        if os.path.exists(src) and os.path.abspath(src) != os.path.join(out_dir, name):
            shutil.copyfile(src, os.path.join(out_dir, name))
    print(f"wrote {args.out}: {os.path.getsize(args.out)} bytes, {sum(1 for n in model.graph.node if n.op_type == 'Scan')} scans, "
          f"sha256 {sha256(args.out)}")


if __name__ == "__main__":
    main()
