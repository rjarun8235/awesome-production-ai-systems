"""Token bucket, retry budget, backoff and circuit breaker. Clocks are injected for tests."""

from __future__ import annotations

import random
import time
from collections import deque
from collections.abc import Callable

Clock = Callable[[], float]


class TokenBucket:
    """Starts full and refills continuously, so there is no thundering herd at each minute."""

    def __init__(self, per_minute: float, clock: Clock = time.monotonic):
        self.capacity = float(per_minute)
        self._rate = per_minute / 60.0
        self._clock = clock
        self._level = self.capacity
        self._updated = clock()

    def _refill(self) -> None:
        now = self._clock()
        self._level = min(self.capacity, self._level + (now - self._updated) * self._rate)
        self._updated = now

    def try_take(self, amount: float) -> float:
        """Take `amount` and return 0, or take nothing and return the seconds to wait."""
        self._refill()
        if amount <= self._level:
            self._level -= amount
            return 0.0
        return (amount - self._level) / self._rate

    def give_back(self, amount: float) -> None:
        """Return the unused part of a reservation. Negative amounts charge an overrun."""
        self._refill()
        self._level = min(self.capacity, self._level + amount)


class RetryBudget:
    """Caps retries as a share of traffic, so an outage is not multiplied by the retry count."""

    def __init__(self, ratio: float, floor: float = 10.0):
        self._ratio = ratio
        self._max = max(floor, 1.0)
        self._tokens = self._max  # lets a quiet service retry at all

    def on_request(self) -> None:
        self._tokens = min(self._max, self._tokens + self._ratio)

    def try_spend(self) -> bool:
        if self._tokens < 1.0:
            return False
        self._tokens -= 1.0
        return True


def backoff_s(attempt: int, *, base: float, cap: float, retry_after: float | None = None) -> float:
    """Exponential backoff with full jitter. The server's Retry-After sets the lower bound."""
    jittered = random.uniform(0, min(cap, base * 2**attempt))
    return jittered if retry_after is None else retry_after + jittered


class CircuitBreaker:
    """Opens on a failure *rate*, because consecutive-failure counters miss a 60% brownout."""

    def __init__(
        self,
        *,
        window: int = 20,
        min_calls: int = 5,
        failure_rate: float = 0.5,
        open_s: float = 30.0,
        clock: Clock = time.monotonic,
    ):
        self._results: deque[bool] = deque(maxlen=window)
        self._min_calls = min_calls
        self._failure_rate = failure_rate
        self._open_s = open_s
        self._clock = clock
        self._opened_at: float | None = None
        self._probing = False

    @property
    def state(self) -> str:
        if self._opened_at is None:
            return "closed"
        return "half_open" if self._clock() - self._opened_at >= self._open_s else "open"

    def allow(self) -> bool:
        if self.state == "closed":
            return True
        if self.state == "half_open" and not self._probing:
            self._probing = True  # exactly one caller tests the water
            return True
        return False

    def record(self, success: bool) -> None:
        if self._probing:
            self._probing = False
            if success:
                self._opened_at = None
                self._results.clear()
            else:
                self._opened_at = self._clock()
            return
        self._results.append(success)
        if self._opened_at is not None or len(self._results) < self._min_calls:
            return
        if self._results.count(False) / len(self._results) >= self._failure_rate:
            self._opened_at = self._clock()

    def release(self) -> None:
        """The call ended without saying anything about provider health, for example cancelled."""
        self._probing = False
