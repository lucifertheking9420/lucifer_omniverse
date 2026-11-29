"""Pytest bridge running Node.js syntax checks & standalone Apps Script / Worker tests."""

import re
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT_DIR = Path(__file__).resolve().parents[2]


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js is required for standalone JS checks")
def test_standalone_apps_script_and_cloudflare_worker_suites() -> None:
    proxy_js = ROOT_DIR / "cloudflare_worker" / "proxy.js"
    code_gs = ROOT_DIR / "apps_script" / "Code.gs"
    index_html = ROOT_DIR / "apps_script" / "Index.html"

    # 1. Syntax check proxy.js
    res_proxy = subprocess.run(
        ["node", "--check", str(proxy_js)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_proxy.returncode == 0, res_proxy.stderr

    # 2. Syntax check Code.gs
    res_gs = subprocess.run(
        ["node", "--check", "--input-type=commonjs"],
        input=code_gs.read_text(encoding="utf-8"),
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_gs.returncode == 0, res_gs.stderr

    # 3. Syntax check inline <script> inside Index.html
    html_text = index_html.read_text(encoding="utf-8")
    scripts = re.findall(r"<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)</script>", html_text, re.IGNORECASE)
    assert len(scripts) >= 1
    for script_body in scripts:
        res_html_js = subprocess.run(
            ["node", "--check", "--input-type=commonjs"],
            input=script_body,
            capture_output=True,
            text=True,
            check=False,
        )
        assert res_html_js.returncode == 0, res_html_js.stderr

    # 4. Run Node unit tests for Cloudflare Worker proxy & Apps Script Code.gs
    res_node_test = subprocess.run(
        [
            "node",
            "--test",
            str(ROOT_DIR / "tests" / "test_cloudflare_proxy.mjs"),
            str(ROOT_DIR / "tests" / "test_apps_script_standalone.mjs"),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert res_node_test.returncode == 0, f"{res_node_test.stdout}\n{res_node_test.stderr}"
