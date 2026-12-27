from dune_freight import fee


def test_dry():
    assert fee(0) == 0
