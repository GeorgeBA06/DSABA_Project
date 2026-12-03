#!/usr/bin/env python3
"""Compatibility entry point for the shared offline Java checks.

The API checker compiles services, controllers, and test sources with the same
maintained stubs, then executes PurePolicyChecks. Real integration tests require
Maven and PostgreSQL/Testcontainers.
"""

from pathlib import Path
import runpy


if __name__ == "__main__":
    runpy.run_path(
        str(Path(__file__).with_name("verify_api_offline.py")), run_name="__main__"
    )
