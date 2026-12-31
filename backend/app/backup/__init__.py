"""Host-side nanoclaw backup / restore library.

Backups read the nanoclaw checkout and write archives + restore scripts to an
operator-owned backup folder. Use `python -m app.backup.cli ...` on the host;
the dashboard service no longer exposes any backup endpoints.
"""

from .archive import create_backup, list_backups
from .manifest import CATEGORIES, CATEGORY_LABELS
from .restore import compute_plan, generate_restore_script

__all__ = [
    "CATEGORIES",
    "CATEGORY_LABELS",
    "compute_plan",
    "create_backup",
    "generate_restore_script",
    "list_backups",
]
