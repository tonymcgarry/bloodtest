#!/usr/bin/env python3
"""Writes bloodtest/viewer.blood from tools/viewer.html, the page of the HTML report.

    python3 tools/make-viewer.py

Run it after editing viewer.html. The page is cut where the run's data goes, and each half becomes a raw string.
"""
import pathlib, sys

root = pathlib.Path(__file__).resolve().parent.parent
page = (root / "tools/viewer.html").read_text()
if '"#' in page:
    sys.exit('viewer.html holds "# somewhere, which would end a raw string: write the text another way')
head, mark, tail = page.partition("/*DATA*/")
if not mark:
    sys.exit("viewer.html has no /*DATA*/ where the run's data goes")
(root / "bloodtest/viewer.blood").write_text(
    "/// The page of the HTML report. The run's data is written between its two halves.\n"
    "/// Made from tools/viewer.html by tools/make-viewer.py: change that file, not this one.\n"
    "namespace bloodtest\n\n"
    f'const VIEWER_HEAD: str = r#"{head}"#\n\n'
    f'const VIEWER_TAIL: str = r#"{tail}"#\n'
)
