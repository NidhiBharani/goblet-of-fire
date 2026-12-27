def dispatch(batch):
    cost = sum(batch)
    return cost / len(batch)
