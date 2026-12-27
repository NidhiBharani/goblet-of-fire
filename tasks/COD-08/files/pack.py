from pathlib import Path

rows = Path("ids.txt").read_text().splitlines()
Path("packed.txt").write_text("".join(f"{int(row)}\n" for row in rows))
