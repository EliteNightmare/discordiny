#!/usr/bin/env python3
"""Cybrancee entrypoint: supervise Discord's gateway and the Beta tracker separately."""

from __future__ import annotations

import logging
import os
import pathlib
import signal
import subprocess
import sys
import time
from dataclasses import dataclass, field

from tracker import process_lock

BASE = pathlib.Path(__file__).resolve().parent
HEALTH_FILE = BASE / ".tracker-health.json"
LOG = logging.getLogger("discordiny-host")


def child_env(service):
    """Keep process-specific credentials out of the other child's environment."""
    env = os.environ.copy()
    if service == "tracker":
        for key in ("DISCORD_BOT_TOKEN", "DISCORD_TOKEN", "BOT_TOKEN", "DISCORD_CLIENT_SECRET"):
            env.pop(key, None)
    if service == "bot":
        for key in ("BUNGIE_API_KEY", "DISCORDINY_TRACKER_TOKEN", "DESTINY_TRACKER_TOKEN"):
            env.pop(key, None)
    env["PYTHONUNBUFFERED"] = "1"
    return env


def clear_health(path):
    if path is not None:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            LOG.warning("Unable to clear collector status file; its timestamp will expire")


@dataclass
class Service:
    name: str
    command: list[str]
    env: dict[str, str] = field(repr=False)
    health_file: pathlib.Path | None = None
    process: subprocess.Popen | None = field(default=None, repr=False)
    started: float = 0
    next_start: float = 0
    failures: int = 0

    def defer(self, now):
        self.failures += 1
        delay = min(300, 5 * 2 ** min(self.failures - 1, 6))
        self.next_start = now + delay
        LOG.warning("%s will restart in %s seconds", self.name, delay)

    def tick(self, now, popen=subprocess.Popen):
        if self.process is not None:
            code = self.process.poll()
            if code is None:
                return
            self.process = None
            clear_health(self.health_file)
            LOG.warning("%s exited (code %s)", self.name, code)
            if now - self.started >= 120:
                self.failures = 0
            self.defer(now)
        if now < self.next_start:
            return
        clear_health(self.health_file)
        try:
            self.process = popen(self.command, cwd=BASE, env=self.env)
        except OSError:
            LOG.error("%s could not start", self.name)
            self.defer(now)
            return
        self.started = now
        LOG.info("Started %s", self.name)


def services():
    # The tracker owns its durable SQLite lock and uses its existing config.
    # The bot reads only a tiny, local, aggregate heartbeat file.
    return [
        Service("tracker", [sys.executable,"-u",str(BASE/"tracker.py"),"--health-file",str(HEALTH_FILE)],
                child_env("tracker"), health_file=HEALTH_FILE),
        Service("bot", [sys.executable,"-u",str(BASE/"discord_bot.py")], child_env("bot")),
    ]


def stop_services(children, grace=15):
    # Signal both first so neither has to wait on the other to shut down.
    for service in children:
        p = service.process
        if p is not None and p.poll() is None:
            try:
                p.terminate()
            except ProcessLookupError:
                pass
    deadline = time.monotonic() + grace
    for service in children:
        p = service.process
        if p is not None:
            try:
                p.wait(timeout=max(0, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                p.kill()
                p.wait()
            service.process = None
        clear_health(service.health_file)


def main():
    logging.basicConfig(level=logging.INFO,format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    stopping = False

    def stop(_signum, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    # Avoid two supervisors opening two Discord gateway sessions in one directory.
    with process_lock(BASE/".discordiny-supervisor"):
        children = services()
        LOG.info("Discordiny host supervisor started")
        try:
            while not stopping:
                now = time.monotonic()
                for service in children:
                    if stopping:
                        break
                    service.tick(now)
                time.sleep(1)
        finally:
            stop_services(children)
            LOG.info("Discordiny host stopped; tracker state retained")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
