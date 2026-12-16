"""Chinese Learning Assistant for Anki Desktop."""

import sys

if getattr(sys.modules.get("aqt"), "mw", None) is not None:
    from . import controller as controller
