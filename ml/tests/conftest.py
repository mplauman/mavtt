from __future__ import annotations

from pathlib import Path

import numpy as np
import onnx
import pytest
from onnx import TensorProto, helper

from mavtt_ml.version import MODEL_CONTRACT, model_version


@pytest.fixture(scope="session")
def dummy_onnx_path(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Build a minimal valid ``hvj`` ONNX model once per test session."""
    weights = np.zeros((3, 3, 1, 1), dtype=np.float32)
    bias = np.zeros((3,), dtype=np.float32)
    w_init = helper.make_tensor(
        "conv.weight", TensorProto.FLOAT, [3, 3, 1, 1], weights.ravel().tolist()
    )
    b_init = helper.make_tensor("conv.bias", TensorProto.FLOAT, [3], bias.tolist())

    conv = helper.make_node(
        "Conv",
        inputs=["rgb", "conv.weight", "conv.bias"],
        outputs=["logits"],
        kernel_shape=[1, 1],
    )
    sig = helper.make_node("Sigmoid", inputs=["logits"], outputs=["hvj"])

    inp = helper.make_tensor_value_info(
        "rgb", TensorProto.FLOAT, ["batch", 3, "height", "width"]
    )
    out = helper.make_tensor_value_info(
        "hvj", TensorProto.FLOAT, ["batch", 3, "height", "width"]
    )
    graph = helper.make_graph(
        [conv, sig], "dummy_hvj", [inp], [out], initializer=[w_init, b_init]
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)])
    model.ir_version = 9
    for key, value in [
        ("model_version", model_version()),
        ("model_contract", MODEL_CONTRACT),
    ]:
        entry = model.metadata_props.add()
        entry.key = key
        entry.value = value

    out_path = tmp_path_factory.mktemp("onnx") / "dummy_grid_estimator.onnx"
    onnx.save(model, str(out_path))
    return out_path
