def render(rows):
    labels = []
    for name, size in rows:
        name = name.strip()
        if not name:
            continue
        name = name.upper()
        if size == 1:
            unit = "box"
        else:
            unit = "boxes"
        labels.append(f"{name}: {size} {unit}")
    return "\n".join(labels)
