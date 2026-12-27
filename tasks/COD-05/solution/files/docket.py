def label(name, size):
    unit = "box" if size == 1 else "boxes"
    return f"{name.strip().upper()}: {size} {unit}"


def render(rows):
    return "\n".join(label(n, s) for n, s in rows if n.strip())
