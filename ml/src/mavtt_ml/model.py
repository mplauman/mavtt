"""Compact timm-backed U-Net/FPN student model for H/V/J heatmap prediction."""

from __future__ import annotations

import timm
import torch
import torch.nn as nn
import torch.nn.functional as F


class _ConvBlock(nn.Module):
    def __init__(self, in_ch: int, out_ch: int) -> None:
        super().__init__()
        self.block = nn.Sequential(
            nn.Conv2d(in_ch, out_ch, kernel_size=3, padding=1, bias=False),
            nn.BatchNorm2d(out_ch),
            nn.SiLU(inplace=True),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.block(x)


class GridHeatmapNet(nn.Module):
    """Predicts ``(B, 3, H, W)`` H/V/J logits from normalized RGB images."""

    def __init__(
        self,
        backbone_name: str = "mobilenetv3_small_100",
        *,
        pretrained: bool = True,
        decoder_channels: int = 64,
    ) -> None:
        super().__init__()
        self.backbone_name = backbone_name
        self.encoder = timm.create_model(
            backbone_name, pretrained=pretrained, features_only=True
        )
        in_channels: list[int] = list(self.encoder.feature_info.channels())

        self.laterals = nn.ModuleList(
            [nn.Conv2d(ch, decoder_channels, kernel_size=1) for ch in in_channels]
        )
        self.smooth = nn.ModuleList(
            [_ConvBlock(decoder_channels, decoder_channels) for _ in in_channels]
        )
        self.head = nn.Conv2d(decoder_channels, 3, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        feats: list[torch.Tensor] = self.encoder(x)
        # Top-down FPN fusion from deepest stage to stride-2 stage.
        cur = self.smooth[-1](self.laterals[-1](feats[-1]))
        for idx in range(len(feats) - 2, -1, -1):
            lat = self.laterals[idx](feats[idx])
            up = F.interpolate(
                cur, size=lat.shape[-2:], mode="bilinear", align_corners=False
            )
            cur = self.smooth[idx](lat + up)

        logits = self.head(cur)
        return F.interpolate(
            logits, size=x.shape[-2:], mode="bilinear", align_corners=False
        )

    @torch.no_grad()
    def predict_probs(self, x: torch.Tensor) -> torch.Tensor:
        return torch.sigmoid(self(x))
