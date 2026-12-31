"""Model pricing and context-window limits -> estimated token cost.

Rates are USD per million tokens. This is an estimate, never a bill.
Override by pointing NANOCLAW_PRICING_FILE at a JSON file with the same shape.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, Optional

DEFAULT_PRICING: Dict[str, Any] = {
    "default_context_limit": 200_000,
    "models": {
        # Ordered dict: first key contained in the lower-cased model id wins.
        "opus": {
            "input": 15.0,
            "output": 75.0,
            "cache_read": 1.5,
            "cache_write": 18.75,
            "context_limit": 200_000,
        },
        "sonnet": {
            "input": 3.0,
            "output": 15.0,
            "cache_read": 0.3,
            "cache_write": 3.75,
            "context_limit": 200_000,
        },
        "haiku": {
            "input": 0.8,
            "output": 4.0,
            "cache_read": 0.08,
            "cache_write": 1.0,
            "context_limit": 200_000,
        },
    },
}


def load_pricing(path: Optional[str] = None) -> Dict[str, Any]:
    if not path:
        return DEFAULT_PRICING
    try:
        data = json.loads(Path(path).expanduser().read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("models"), dict):
            merged = {**DEFAULT_PRICING, "models": {**data["models"]}}
            return merged
    except (OSError, json.JSONDecodeError):
        pass
    return DEFAULT_PRICING


class Pricing:
    def __init__(self, path: Optional[str] = None) -> None:
        self.table = load_pricing(path)
        self.models: Dict[str, Dict[str, Any]] = self.table.get("models", {})
        self.default_context_limit = int(self.table.get("default_context_limit", 200_000))
        self.unknown_models: set[str] = set()

    def _rate(self, model: Optional[str], record_unknown: bool = True) -> Optional[Dict[str, Any]]:
        if not model:
            return None
        lowered = model.lower()
        for key, rates in self.models.items():
            if key.lower() in lowered:
                return rates
        if record_unknown and model not in self.unknown_models:
            self.unknown_models.add(model)
        return None

    def context_limit(self, model: Optional[str]) -> int:
        rates = self._rate(model, record_unknown=False)
        if rates and rates.get("context_limit"):
            return int(rates["context_limit"])
        return self.default_context_limit

    def cost(self, model: Optional[str], tokens: Dict[str, int]) -> Optional[float]:
        """Return USD estimate for token counts, or None when the model is unknown."""
        rates = self._rate(model)
        if not rates:
            return None
        total = (
            tokens.get("input", 0) * float(rates.get("input", 0.0))
            + tokens.get("output", 0) * float(rates.get("output", 0.0))
            + tokens.get("cache_read", 0) * float(rates.get("cache_read", 0.0))
            + tokens.get("cache_write", 0) * float(rates.get("cache_write", 0.0))
        )
        return round(total / 1_000_000, 6)

    def note(self) -> str:
        return "Estimated cost: runtime-recorded where available, otherwise public model rates. Not a bill."
