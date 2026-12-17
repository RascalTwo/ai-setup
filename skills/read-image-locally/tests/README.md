# Tests

`tests/run-tests.sh` verifies the engine (success + failure paths) and runs `tests/test_engine.py`, which needs no model: Ollama host handling, tier-name matching, the exact `--claude` command line (a fake `claude` on PATH records it) and its cleanup on timeout, and `--private` leaving nothing in the home and temp folders. `python3 tests/test_engine.py` also runs on Windows. Run both after changing the engine.
